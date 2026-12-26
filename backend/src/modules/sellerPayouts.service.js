const db = require('../db.service');
const {
  ValidationError,
  NotFoundError,
  ConflictError,
  ForbiddenError,
  ConfigurationError,
} = require('../lib/errors');
const events = require('../lib/events');
const eventBus = require('../lib/eventBus');
const orders = require('./orders.service');
const disputes = require('./disputes.service');
const listings = require('./listings.service');
const users = require('./users.service');
const reservations = require('./reservations.service');
const escrowPayments = require('./escrowPayments.service');
const moneyAudit = require('./moneyAudit.service');
const settlement = require('./settlement.service');
const { formatPakistanDateTime, formatPakistanDate } = require('../lib/pakistanTime');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_METHODS = ['bank', 'easypaisa', 'jazzcash'];
const PAYOUT_APPROVAL_THRESHOLD_SETTING = 'payout_two_admin_threshold';
const NUMERIC_SETTING_PATTERN = '^[+]?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$';
const MAX_PAYOUT_EXPORT_ROWS = 5000;
const SALES_REPORT_PAGE_SIZE = 25;
const PAYOUT_EXPORT_COLUMNS = [
  ['payoutId', 'id'],
  ['orderId', 'order_id'],
  ['sellerId', 'seller_id'],
  ['attempt', 'attempt'],
  ['status', 'status'],
  ['amount', 'amount'],
  ['currency', 'currency'],
  ['method', 'method'],
  ['transferReference', 'transfer_reference'],
  ['initiatedAt', 'initiated_at'],
  ['paidOn', 'paid_on'],
  ['paidAt', 'paid_at'],
];

const PAYOUT_EXPORT_HEADERS = [
  'payoutId',
  'orderId',
  'sellerId',
  'attempt',
  'status',
  'amount',
  'currency',
  'method',
  'transferReference',
  'initiatedAt_pkt',
  'initiatedAt_utc',
  'paidOn_pkt',
  'paidOn_utc',
  'paidAt_pkt',
  'paidAt_utc',
];

function utcIsoValue(value) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value) return value;
  return null;
}

async function getApprovalRequirement(client, amount) {
  let threshold;
  try {
    const settings = await settlement.getSettingsForTransaction(client, [PAYOUT_APPROVAL_THRESHOLD_SETTING]);
    threshold = settings[PAYOUT_APPROVAL_THRESHOLD_SETTING];
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    return { valid: false, required: false };
  }

  const { rows } = await client.query(
    `SELECT CASE
       WHEN $1::text ~ $3 THEN
         CASE WHEN $1::numeric > 0 THEN $2::numeric > $1::numeric ELSE NULL END
       ELSE NULL
     END AS requires_approval`,
    [threshold, amount, NUMERIC_SETTING_PATTERN]
  );
  const required = rows[0].requires_approval;
  return { valid: required !== null, required: required === true };
}

async function getPayoutApprovalThreshold() {
  try {
    return await settlement.getSetting(PAYOUT_APPROVAL_THRESHOLD_SETTING);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    return null;
  }
}

function assertUuid(id, name = 'id') {
  if (typeof id !== 'string' || !UUID_REGEX.test(id)) {
    throw new ValidationError(`${name} must be a valid UUID.`);
  }
}

function validatePaidOn(paidOn) {
  if (typeof paidOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
    throw new ValidationError('paidOn must be a valid date in YYYY-MM-DD format.');
  }
  const [year, month, day] = paidOn.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new ValidationError('paidOn must be a valid calendar date.');
  }
  return paidOn;
}

/** FR-48, FR-65: return the server's business calendar date independently of the session timezone. */
async function getBusinessDate(client) {
  const { rows } = await client.query(
    `SELECT (now() AT TIME ZONE 'Asia/Karachi')::date::text AS business_date`
  );
  return rows[0].business_date;
}

/** FR-48: format PostgreSQL DATE values without shifting their local calendar date. */
function dateOnly(value) {
  if (value instanceof Date) {
    const year = String(value.getUTCFullYear()).padStart(4, '0');
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  if (typeof value === 'string') return value.slice(0, 10);
  return null;
}

function validateExportDate(value, name) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ValidationError(`${name} must be a valid date in YYYY-MM-DD format.`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new ValidationError(`${name} must be a valid calendar date.`);
  }
  return value;
}

/** FR-48: escape one cell for the Admin payout CSV and prevent formula injection. */
function csvCell(value) {
  if (value === null || value === undefined) return '';
  let cell = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  if (/[,"\r\n]/.test(cell)) cell = `"${cell.replace(/"/g, '""')}"`;
  return cell;
}

function decimalToMinorUnits(value, fieldName) {
  const text = String(value);
  const match = /^(-?)(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new ConfigurationError(`Invalid ${fieldName} value in a financial record.`);
  const amount = BigInt(match[2]) * 100n + BigInt((match[3] || '').padEnd(2, '0'));
  return match[1] ? -amount : amount;
}

function minorUnitsToDecimal(value) {
  const sign = value < 0n ? '-' : '';
  const absolute = value < 0n ? -value : value;
  return `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

function dateDaysBefore(value, days) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function addSalesAmount(target, key, value) {
  target[key] += decimalToMinorUnits(value || '0.00', key);
}

function newSalesTotals() {
  return {
    completedOrders: 0,
    grossItemSales: 0n,
    deliveryFees: 0n,
    commissionEarned: 0n,
    commissionRealised: 0n,
    refundsTotal: 0n,
    sellerPayoutsPaid: 0n,
    stillOwed: 0n,
  };
}

function finishSalesTotals(totals) {
  return {
    completedOrders: totals.completedOrders,
    grossItemSales: minorUnitsToDecimal(totals.grossItemSales),
    deliveryFees: minorUnitsToDecimal(totals.deliveryFees),
    commissionEarned: minorUnitsToDecimal(totals.commissionEarned),
    commissionRealised: minorUnitsToDecimal(totals.commissionRealised),
    refundsTotal: minorUnitsToDecimal(totals.refundsTotal),
    sellerPayoutsPaid: minorUnitsToDecimal(totals.sellerPayoutsPaid),
    stillOwed: minorUnitsToDecimal(totals.stillOwed),
  };
}

function reportSalesIssue(issues, row, reason, values = {}) {
  issues.push({
    orderId: row.order_id,
    sellerName: row.seller_name,
    reason,
    ...values,
  });
}

async function resolveSalesPeriod(client, query) {
  const { rows } = await client.query(
    `SELECT timezone('Asia/Karachi', now())::date::text AS today`
  );
  const today = rows[0].today;
  const to = query.to === undefined || query.to === '' ? today : validateExportDate(query.to, 'to');
  const from = query.from === undefined || query.from === ''
    ? dateDaysBefore(to, 29)
    : validateExportDate(query.from, 'from');
  if (from > to) throw new ValidationError('from must be on or before to.');
  const dayCount = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86400000 + 1;
  if (dayCount > 366) throw new ValidationError('Sales report date range cannot exceed 366 days.');
  return { from, to };
}

async function buildAdminSalesReport(client, query = {}, { includeAllSellers = false } = {}) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    throw new ValidationError('Sales report filters must be an object.');
  }
  const search = query.search === undefined ? '' : query.search;
  if (typeof search !== 'string' || search.trim().length > 100) {
    throw new ValidationError('search must be a seller name of at most 100 characters.');
  }
  const normalizedSearch = search.trim().toLocaleLowerCase();
  let offset = 0;
  if (query.offset !== undefined && query.offset !== '') {
    offset = Number(query.offset);
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new ValidationError('offset must be a non-negative integer.');
    }
  }
  const period = await resolveSalesPeriod(client, query);
  const { rows } = await client.query(
    `WITH refund_totals AS (
       SELECT order_id,
             (SUM(amount) FILTER (WHERE status = 'succeeded'))::text AS refunds_total,
             (SUM(COALESCE(item_amount, amount)) FILTER (WHERE status = 'succeeded'))::text AS refunded_item_amount
       FROM refunds
       GROUP BY order_id
     ),
     payout_totals AS (
       SELECT order_id,
             (SUM(amount) FILTER (WHERE status = 'paid'))::text AS paid_amount,
             (SUM(amount) FILTER (WHERE status = 'initiated'))::text AS initiated_amount,
              COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_count,
              COUNT(*) FILTER (WHERE status = 'initiated')::int AS initiated_count
       FROM seller_payouts
       GROUP BY order_id
     ),
     held_totals AS (
       SELECT order_id, SUM(amount)::text AS held_amount
       FROM seller_held_funds
       WHERE state = 'held'
       GROUP BY order_id
     ),
     payout_ledger_totals AS (
       SELECT order_id,
              (SUM(amount) FILTER (WHERE entry_type = 'seller_payout_manual'))::text AS ledger_amount,
              COUNT(*) FILTER (WHERE entry_type = 'seller_payout_manual')::int AS ledger_count
       FROM ledger_entries
       GROUP BY order_id
     )
     SELECT o.id AS order_id,
            o.seller_id,
            COALESCE(NULLIF(BTRIM(sp.display_alias), ''), u.full_name) AS seller_name,
            r.item_price_snapshot::text AS item_price,
            r.delivery_fee_snapshot::text AS delivery_fee,
            r.commission_percent_snapshot::text AS commission_percent_snapshot,
            s.commission_percent::text AS settlement_commission_percent,
            s.commission_amount::text AS settlement_commission_amount,
            s.seller_net_payout::text AS settlement_seller_net,
            s.refunded_item_amount::text AS settlement_refunded_item_amount,
            COALESCE(refund_totals.refunds_total, '0.00') AS refunds_total,
            COALESCE(refund_totals.refunded_item_amount, '0.00') AS refunded_item_amount,
            COALESCE(payout_totals.paid_amount, '0.00') AS paid_amount,
            COALESCE(payout_totals.initiated_amount, '0.00') AS initiated_amount,
            COALESCE(payout_totals.paid_count, 0) AS paid_count,
            COALESCE(payout_totals.initiated_count, 0) AS initiated_count,
            COALESCE(held_totals.held_amount, '0.00') AS held_amount,
            COALESCE(payout_ledger_totals.ledger_amount, '0.00') AS ledger_amount,
            COALESCE(payout_ledger_totals.ledger_count, 0) AS ledger_count,
            EXISTS (
              SELECT 1 FROM disputes
              WHERE disputes.order_id = o.id
                AND disputes.status = 'resolved_refund'
                AND disputes.outcome = 'buyer_favor'
            ) AS dispute_lost
     FROM orders o
     JOIN reservations r ON r.id = o.reservation_id
     JOIN users u ON u.id = o.seller_id
     LEFT JOIN seller_profiles sp ON sp.user_id = o.seller_id
     LEFT JOIN settlements s ON s.order_id = o.id
     LEFT JOIN refund_totals ON refund_totals.order_id = o.id
     LEFT JOIN payout_totals ON payout_totals.order_id = o.id
     LEFT JOIN held_totals ON held_totals.order_id = o.id
     LEFT JOIN payout_ledger_totals ON payout_ledger_totals.order_id = o.id
     WHERE o.status = 'completed'
       AND o.completed_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Karachi')
       AND o.completed_at < (($2::date + INTERVAL '1 day') AT TIME ZONE 'Asia/Karachi')
     ORDER BY o.completed_at, o.id`,
    [period.from, period.to]
  );

  // cross-module read: orders (orders.service.js), reservations (reservations.service.js), users and seller_profiles (users.service.js), disputes (disputes.service.js), refunds and ledger_entries (escrowPayments.service.js), seller_held_funds (sellerHeldFunds.service.js), settlements (settlement.service.js); bounded Admin report view.
  const totals = newSalesTotals();
  const sellersById = new Map();
  const dataIssues = [];
  for (const row of rows) {
    let seller = sellersById.get(row.seller_id);
    if (!seller) {
      seller = {
        sellerId: row.seller_id,
        sellerName: row.seller_name,
        orders: 0,
        sales: 0n,
        commissionEarned: 0n,
        commissionRealised: 0n,
        paidOut: 0n,
        stillOwed: 0n,
      };
      sellersById.set(row.seller_id, seller);
    }

    totals.completedOrders += 1;
    seller.orders += 1;
    addSalesAmount(totals, 'grossItemSales', row.item_price);
    addSalesAmount(totals, 'deliveryFees', row.delivery_fee);
    addSalesAmount(totals, 'refundsTotal', row.refunds_total);
    addSalesAmount(totals, 'sellerPayoutsPaid', row.paid_amount);
    addSalesAmount(totals, 'stillOwed', row.held_amount);
    addSalesAmount(totals, 'stillOwed', row.initiated_amount);
    addSalesAmount(seller, 'sales', row.item_price);
    addSalesAmount(seller, 'paidOut', row.paid_amount);
    addSalesAmount(seller, 'stillOwed', row.held_amount);
    addSalesAmount(seller, 'stillOwed', row.initiated_amount);

    const paidAmount = decimalToMinorUnits(row.paid_amount, 'paid payout');
    const ledgerAmount = decimalToMinorUnits(row.ledger_amount, 'payout ledger');
    if (Number(row.paid_count) > 0 || Number(row.ledger_count) > 0) {
      if (Number(row.paid_count) !== 1 || Number(row.ledger_count) !== 1 || ledgerAmount !== -paidAmount) {
        reportSalesIssue(dataIssues, row, 'paid_payout_ledger_mismatch', {
          paidPayoutAmount: row.paid_amount,
          ledgerPayoutAmount: row.ledger_amount,
        });
      }
    }

    const heldAndInitiated = decimalToMinorUnits(row.held_amount, 'held payout') +
      decimalToMinorUnits(row.initiated_amount, 'initiated payout');
    if (row.settlement_seller_net !== null) {
      const settlementNet = decimalToMinorUnits(row.settlement_seller_net, 'settlement seller net');
      const payoutAmount = Number(row.paid_count) > 0 ? paidAmount : heldAndInitiated;
      if ((Number(row.paid_count) > 0 || Number(row.initiated_count) > 0 || heldAndInitiated > 0n) &&
          payoutAmount !== settlementNet) {
        reportSalesIssue(dataIssues, row, 'settlement_payout_mismatch', {
          settlementSellerNet: row.settlement_seller_net,
          paidPayoutAmount: row.paid_amount,
          heldAndInitiatedAmount: minorUnitsToDecimal(heldAndInitiated),
        });
      }
    }

    const itemPrice = decimalToMinorUnits(row.item_price, 'item price');
    const currentRefundedItem = decimalToMinorUnits(row.refunded_item_amount, 'refunded item amount');
    const fullyRefunded = currentRefundedItem >= itemPrice;
    let commissionAmount = null;
    if (!row.settlement_commission_amount) {
      if (!fullyRefunded && !row.dispute_lost) {
        reportSalesIssue(dataIssues, row, 'settlement_missing');
      }
    } else {
      let settlementMismatch = false;
      const settlementRefunded = decimalToMinorUnits(row.settlement_refunded_item_amount, 'settlement refunded item amount');
      if (settlementRefunded !== currentRefundedItem) {
        reportSalesIssue(dataIssues, row, 'refund_snapshot_differs', {
          settlementRefundedItemAmount: row.settlement_refunded_item_amount,
          currentRefundedItemAmount: row.refunded_item_amount,
        });
      }
      if (decimalToMinorUnits(row.commission_percent_snapshot, 'commission percent snapshot') !==
          decimalToMinorUnits(row.settlement_commission_percent, 'settlement commission percent')) {
        settlementMismatch = true;
        reportSalesIssue(dataIssues, row, 'commission_percent_snapshot_mismatch', {
          reservationCommissionPercent: row.commission_percent_snapshot,
          settlementCommissionPercent: row.settlement_commission_percent,
        });
      }
      const expected = settlement.calculateReservationSettlement(
        row.item_price,
        row.settlement_commission_percent,
        row.settlement_refunded_item_amount
      );
      if (!expected ||
          decimalToMinorUnits(expected.commissionAmount, 'expected commission') !==
            decimalToMinorUnits(row.settlement_commission_amount, 'settlement commission') ||
          decimalToMinorUnits(expected.sellerNetAmount, 'expected seller net') !==
            decimalToMinorUnits(row.settlement_seller_net, 'settlement seller net')) {
        settlementMismatch = true;
        reportSalesIssue(dataIssues, row, 'settlement_snapshot_mismatch', {
          settlementCommissionAmount: row.settlement_commission_amount,
          settlementSellerNet: row.settlement_seller_net,
        });
      } else if (!settlementMismatch && !fullyRefunded && !row.dispute_lost) {
        commissionAmount = row.settlement_commission_amount;
      }
    }

    if (commissionAmount !== null) {
      addSalesAmount(totals, 'commissionEarned', commissionAmount);
      addSalesAmount(seller, 'commissionEarned', commissionAmount);
      if (Number(row.paid_count) > 0) {
        addSalesAmount(totals, 'commissionRealised', commissionAmount);
        addSalesAmount(seller, 'commissionRealised', commissionAmount);
      }
    }
  }

  const allSellers = [...sellersById.values()];
  for (const seller of allSellers) {
    seller.sales = minorUnitsToDecimal(seller.sales);
    seller.commissionEarned = minorUnitsToDecimal(seller.commissionEarned);
    seller.commissionRealised = minorUnitsToDecimal(seller.commissionRealised);
    seller.paidOut = minorUnitsToDecimal(seller.paidOut);
    seller.stillOwed = minorUnitsToDecimal(seller.stillOwed);
    delete seller.sellerId;
  }
  const filteredSellers = allSellers
    .filter((seller) => seller.sellerName.toLocaleLowerCase().includes(normalizedSearch))
    .sort((left, right) => {
      const leftSales = decimalToMinorUnits(left.sales, 'seller sales');
      const rightSales = decimalToMinorUnits(right.sales, 'seller sales');
      return leftSales === rightSales
        ? left.sellerName.localeCompare(right.sellerName)
        : leftSales > rightSales ? -1 : 1;
    });
  const totalSellers = filteredSellers.length;
  const page = includeAllSellers
    ? filteredSellers
    : filteredSellers.slice(offset, offset + SALES_REPORT_PAGE_SIZE);
  return {
    period,
    totals: finishSalesTotals(totals),
    sellers: page,
    totalSellers,
    nextOffset: !includeAllSellers && offset + page.length < totalSellers
      ? offset + page.length
      : null,
    dataIssues,
  };
}

/** FR-48: build a read-only Admin sales and commission report from settlement snapshots. */
async function getAdminSalesReport(query = {}) {
  return db.withTransaction(async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    return buildAdminSalesReport(client, query);
  });
}

/** FR-48: export the Admin sales report CSV with a fresh payout.export step-up grant. */
async function exportAdminSalesReportCsv(adminId, sessionId, filters) {
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) {
    throw new ValidationError('Export filters must be an object.');
  }
  if (Object.keys(filters).some((key) => !['from', 'to', 'stepUpGrant'].includes(key))) {
    throw new ValidationError('Only from and to dates are accepted for the sales report export.');
  }
  const stepUpGrant = filters.stepUpGrant;
  if (!stepUpGrant || typeof stepUpGrant !== 'string') {
    throw new ForbiddenError('A valid step-up grant is required.');
  }
  return db.withTransaction(async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const report = await buildAdminSalesReport(
      client,
      { from: filters.from, to: filters.to },
      { includeAllSellers: true }
    );
    if (report.totalSellers > MAX_PAYOUT_EXPORT_ROWS) {
      throw new ValidationError('Sales report export exceeds 5000 sellers; use a narrower date range or search.');
    }
    await users.consumeStepUpGrantWithClient(client, adminId, sessionId, 'payout.export', stepUpGrant);
    const headers = [
      'recordType', 'sellerName', 'ordersCompleted', 'grossItemSales', 'deliveryFees',
      'commissionEarned', 'commissionRealised', 'refundsTotal', 'sellerPayoutsPaid',
      'stillOwed', 'orderId', 'dataIssue', 'issueDetails',
    ];
    const lines = [headers.map(csvCell).join(',')];
    const totals = report.totals;
    lines.push([
      'total', 'All sellers', totals.completedOrders, totals.grossItemSales, totals.deliveryFees,
      totals.commissionEarned, totals.commissionRealised, totals.refundsTotal,
      totals.sellerPayoutsPaid, totals.stillOwed, '', '', '',
    ].map(csvCell).join(','));
    for (const seller of report.sellers) {
      lines.push([
        'seller', seller.sellerName, seller.orders, seller.sales, '',
        seller.commissionEarned, seller.commissionRealised, '', seller.paidOut,
        seller.stillOwed, '', '', '',
      ].map(csvCell).join(','));
    }
    for (const issue of report.dataIssues) {
      lines.push([
        'data_issue', issue.sellerName, '', '', '', '', '', '', '', '',
        issue.orderId, issue.reason,
        JSON.stringify(Object.fromEntries(Object.entries(issue).filter(([key]) =>
          !['orderId', 'sellerName', 'reason'].includes(key)
        ))),
      ].map(csvCell).join(','));
    }
    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'sales_report_exported',
      metadata: {
        from: report.period.from,
        to: report.period.to,
        sellerCount: report.totalSellers,
        issueCount: report.dataIssues.length,
      },
    });
    return lines.join('\r\n');
  });
}

function formatPayoutRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    orderId: row.order_id,
    sellerId: row.seller_id,
    attempt: row.attempt,
    status: row.status,
    amount: row.amount,
    currency: row.currency,
    initiatedBy: row.initiated_by,
    initiatedAt: row.initiated_at,
    method: row.seller_method || row.method || null,
    sellerName: row.seller_name || null,
    maskedLast4: row.seller_last4 || null,
    transferReference: row.transfer_reference || null,
    paidOn: dateOnly(row.paid_on),
    paidBy: row.paid_by || null,
    paidAt: row.paid_at || null,
    approvedBy: row.approved_by || null,
    approvedAt: row.approved_at || null,
    failureReason: row.failure_reason || null,
    failedBy: row.failed_by || null,
    failedAt: row.failed_at || null,
    ...(Object.hasOwn(row, 'requires_approval') ? { requiresApproval: row.requires_approval } : {}),
    disputeHold: row.dispute_hold === true,
    ...(Object.hasOwn(row, 'proof_key') ? {
      hasProof: Boolean(row.proof_key),
      proofUploadedAt: row.proof_uploaded_at || null,
    } : {}),
  };
}

async function assertNoDisputeHold(client, orderId, guards) {
  if (!guards || typeof guards.hasPausedDisputeHold !== 'function' ||
      typeof guards.hasOpenDispute !== 'function' ||
      typeof guards.hasOpenDisputeRefund !== 'function') {
    throw new TypeError('Payout hold and dispute owners are required to record a payout.');
  }
  if (!(await orders.lockReservationOrderForPayout(client, orderId))) {
    throw new NotFoundError('order', orderId);
  }
  const hasPausedHold = await guards.hasPausedDisputeHold(client, orderId);
  const hasOpenDispute = await guards.hasOpenDispute(client, orderId);
  if (hasPausedHold || hasOpenDispute) {
    throw new ConflictError('Payout is paused while an unresolved dispute hold exists.');
  }
  if (await guards.hasOpenDisputeRefund(client, orderId)) {
    throw new ConflictError('Payout is blocked while the dispute refund is unresolved.');
  }
}

/** FR-48: enforce current order/refund/dispute conditions before revealing details or attaching proof. */
async function assertPayoutActionableForDetails(client, {
  sellerId,
  orderId,
  payoutStatus,
  getReservationOrderHold,
  guards,
}) {
  if (typeof getReservationOrderHold !== 'function') {
    throw new TypeError('The payout hold owner is required to validate payout details.');
  }
  const order = await orders.lockReservationOrderForPayout(client, orderId);
  if (!order || order.seller_id !== sellerId) throw new NotFoundError('seller_payout', orderId);
  if (!order.delivered_at || order.status === 'cancelled') {
    throw new ConflictError('Payout details are unavailable for this order.');
  }

  let hold;
  try {
    hold = await getReservationOrderHold(client, orderId);
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw new ConflictError('Payout details are unavailable for this order.');
    }
    throw error;
  }
  const heldOrder = order.status === 'held' && hold.state === 'held';
  const releasedOrder = order.status === 'completed' && hold.state === 'released';
  if (!heldOrder && !releasedOrder) {
    throw new ConflictError('Payout details are unavailable for this order.');
  }

  const { rows: payoutRows } = await client.query(
    `SELECT id, status
       FROM seller_payouts
      WHERE order_id = $1 AND seller_id = $2 AND status IN ('initiated', 'paid')
      FOR UPDATE`,
    [orderId, sellerId]
  );
  if (heldOrder ? payoutRows.length > 0 : !payoutRows.some((row) => row.status === payoutStatus)) {
    throw new ConflictError('Payout details are unavailable for this order.');
  }

  if (heldOrder) {
    const { rows: timingRows } = await client.query(
      `SELECT now() >= GREATEST(
                $1::timestamptz + ($2::text || ' days')::interval,
                $3::timestamptz + ($4::text || ' days')::interval
              ) AS windows_elapsed`,
      [hold.hold_started_at, hold.hold_window_days, order.delivered_at, hold.complaint_window_days]
    );
    if (timingRows[0]?.windows_elapsed !== true) {
      throw new ConflictError('Payout details are unavailable for this order.');
    }
  }

  await assertNoDisputeHold(client, orderId, guards);
  const reservation = await reservations.lockReservationForPayout(client, order.reservation_id);
  if (!reservation || reservation.status !== 'paid') {
    throw new ConflictError('Payout details are unavailable for this order.');
  }
  const paymentRows = await escrowPayments.lockPaymentsForOrder(client, orderId);
  if (paymentRows.filter((payment) => payment.status === 'succeeded').length !== 1) {
    throw new ConflictError('Payout details are unavailable for this order.');
  }
  const refundStatus = await escrowPayments.getPayoutRefundStatus(
    client,
    orderId,
    reservation.item_price_snapshot
  );
  if (refundStatus.hasOpenRefund || refundStatus.fullyRefunded || refundStatus.itemFullyRefunded) {
    throw new ConflictError('Payout details are unavailable for this order.');
  }
  return order;
}

async function lockOrderAndPayoutContext(client, payoutId) {
  const { rows: initialPayoutRows } = await client.query(
    'SELECT id, order_id, seller_id, attempt, status, amount::text, currency FROM seller_payouts WHERE id = $1',
    [payoutId]
  );
  const initialPayout = initialPayoutRows[0];
  if (!initialPayout) throw new NotFoundError('seller_payout', payoutId);

  const context = await orders.getMoneyLockContext(client, initialPayout.order_id);
  if (!context) throw new NotFoundError('order', initialPayout.order_id);
  if (!context.reservation_id) throw new NotFoundError('reservation-backed order', initialPayout.order_id);

  if (!(await listings.lockListingForMoneyAction(client, context.listing_id))) {
    throw new ConflictError('The order listing is no longer available.');
  }
  if (!(await users.lockBuyerForMoneyAction(client, context.buyer_id))) {
    throw new ConflictError('The order buyer is no longer available.');
  }
  const order = await orders.lockReservationOrderForPayout(client, initialPayout.order_id);
  if (!order) throw new ConflictError('The order changed before recording payout.');

  const reservation = await reservations.lockReservationForPayout(client, order.reservation_id);
  if (!reservation) throw new ConflictError('The order reservation changed.');

  const paymentRows = await escrowPayments.lockPaymentsForOrder(client, initialPayout.order_id);
  const payment = paymentRows.find((p) => p.status === 'succeeded');
  if (!payment) throw new ConflictError('Order must have a succeeded payment.');

  const { rows: payoutRows } = await client.query(
    'SELECT * FROM seller_payouts WHERE id = $1 FOR UPDATE',
    [payoutId]
  );
  const payout = payoutRows[0];
  if (!payout) throw new NotFoundError('seller_payout', payoutId);

  return { order, reservation, payment, payout };
}

/** FR-48: insert attempt 1 as initiated payout for an order. */
async function createInitiatedPayout(
  client,
  { orderId, sellerId, amount, currency, initiatedBy },
  guards
) {
  if (amount === null || amount === undefined || amount === '') return null;
  if (typeof amount !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount)) {
    throw new ValidationError('Payout amount must be a non-negative decimal string with at most two decimal places.');
  }
  const [whole, fraction = ''] = amount.split('.');
  if (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) === 0n) return null;
  await assertNoDisputeHold(client, orderId, guards);
  const { rows } = await client.query(
    `INSERT INTO seller_payouts
       (order_id, seller_id, attempt, status, amount, currency, initiated_by)
     VALUES ($1, $2, 1, 'initiated', $3::numeric, $4, $5)
     RETURNING id, order_id, seller_id, attempt, status, amount::text, currency,
               initiated_by, initiated_at`,
    [orderId, sellerId, amount, currency, initiatedBy]
  );
  return rows[0];
}

/** FR-69: return an order's active or paid payout state inside the caller transaction. */
async function getOrderPayoutStatus(client, orderId) {
  const { rows } = await client.query(
    `SELECT status
     FROM seller_payouts
     WHERE order_id = $1
     ORDER BY attempt DESC
     LIMIT 1`,
    [orderId]
  );
  return rows[0]?.status || null;
}

/** FR-45, FR-69: fail initiated payouts in the caller's buyer-favor dispute transaction. */
async function failInitiatedPayoutForDispute(client, { orderId, disputeId, adminId }) {
  if (!client || typeof client.query !== 'function') {
    throw new TypeError('Dispute payout failure requires the resolution transaction.');
  }
  const { rows: payouts } = await client.query(
    `SELECT id, attempt
     FROM seller_payouts
     WHERE order_id = $1 AND status = 'initiated'
     ORDER BY attempt DESC
     FOR UPDATE`,
    [orderId]
  );
  const failedPayoutIds = [];
  for (const payout of payouts) {
    const { rows } = await client.query(
      `UPDATE seller_payouts
       SET status = 'failed',
           failure_reason = 'dispute_decision',
           failed_by = $1,
           failed_at = now()
       WHERE id = $2 AND status = 'initiated'
       RETURNING id`,
      [adminId, payout.id]
    );
    if (!rows[0]) throw new ConflictError('Payout status changed before dispute decision.');
    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_failed_by_dispute',
      orderId,
      reason: 'dispute_decision',
      metadata: {
        payoutId: rows[0].id,
        disputeId,
      },
    });
    failedPayoutIds.push(rows[0].id);
  }
  return failedPayoutIds;
}

/** FR-33b: fail unpaid initiated payouts for lost delivery without touching paid payouts. */
async function failInitiatedPayoutForLostDelivery(client, { orderId, adminId }) {
  if (!client || typeof client.query !== 'function') {
    throw new TypeError('Lost-delivery payout handling requires the resolution transaction.');
  }
  const { rows: payouts } = await client.query(
    `SELECT id, status
     FROM seller_payouts
     WHERE order_id = $1
     ORDER BY attempt DESC
     FOR UPDATE`,
    [orderId]
  );
  const failedPayoutIds = [];
  const paidPayoutIds = [];
  for (const payout of payouts) {
    if (payout.status === 'paid') {
      paidPayoutIds.push(payout.id);
      continue;
    }
    if (payout.status !== 'initiated') continue;
    const { rows } = await client.query(
      `UPDATE seller_payouts
       SET status = 'failed',
           failure_reason = 'delivery_lost',
           failed_by = $1,
           failed_at = now()
       WHERE id = $2 AND status = 'initiated'
       RETURNING id`,
      [adminId, payout.id]
    );
    if (!rows[0]) throw new ConflictError('Payout status changed before lost delivery was recorded.');
    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_failed_by_lost_delivery',
      orderId,
      reason: 'delivery_lost',
      metadata: { payoutId: rows[0].id },
    });
    failedPayoutIds.push(rows[0].id);
  }
  return { failedPayoutIds, paidPayoutIds };
}

/** FR-43, FR-45: fail initiated payouts after an approved return without touching paid payouts. */
async function failInitiatedPayoutForReturn(client, { orderId, adminId, returnRequestId }) {
  if (!client || typeof client.query !== 'function') {
    throw new TypeError('Return payout handling requires the decision transaction.');
  }
  const { rows: payouts } = await client.query(
    `SELECT id, status
     FROM seller_payouts
     WHERE order_id = $1
     ORDER BY attempt DESC
     FOR UPDATE`,
    [orderId]
  );
  const failedPayoutIds = [];
  const paidPayoutIds = [];
  for (const payout of payouts) {
    if (payout.status === 'paid') {
      paidPayoutIds.push(payout.id);
      continue;
    }
    if (payout.status !== 'initiated') continue;
    const { rows } = await client.query(
      `UPDATE seller_payouts
       SET status = 'failed',
           failure_reason = 'return_decision',
           failed_by = $1,
           failed_at = now()
       WHERE id = $2 AND status = 'initiated'
       RETURNING id`,
      [adminId, payout.id]
    );
    if (!rows[0]) throw new ConflictError('Payout status changed before return decision.');
    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_failed_by_return',
      orderId,
      reason: 'return_decision',
      metadata: {
        payoutId: rows[0].id,
        returnRequestId,
      },
    });
    failedPayoutIds.push(rows[0].id);
  }
  return { failedPayoutIds, paidPayoutIds };
}

/** FR-57: fail an initiated payout for a recorded chargeback without touching paid payouts. */
async function failInitiatedPayoutForChargeback(client, { orderId, adminId, chargebackId }) {
  if (!client || typeof client.query !== 'function') {
    throw new TypeError('Chargeback payout handling requires the recording transaction.');
  }
  const { rows: payouts } = await client.query(
    `SELECT id, status
     FROM seller_payouts
     WHERE order_id = $1
     ORDER BY attempt DESC
     FOR UPDATE`,
    [orderId]
  );
  const failedPayoutIds = [];
  const paidPayoutIds = [];
  for (const payout of payouts) {
    if (payout.status === 'paid') {
      paidPayoutIds.push(payout.id);
      continue;
    }
    if (payout.status !== 'initiated') continue;
    const { rows } = await client.query(
      `UPDATE seller_payouts
       SET status = 'failed',
           failure_reason = 'chargeback',
           failed_by = $1,
           failed_at = now()
       WHERE id = $2 AND status = 'initiated'
       RETURNING id`,
      [adminId, payout.id]
    );
    if (!rows[0]) throw new ConflictError('Payout status changed before chargeback was recorded.');
    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_failed_by_chargeback',
      orderId,
      reason: 'chargeback',
      metadata: {
        payoutId: rows[0].id,
        chargebackId,
      },
    });
    failedPayoutIds.push(rows[0].id);
  }
  return { failedPayoutIds, paidPayoutIds };
}

/** FR-48, FR-49: record an initiated payout as paid with transfer details and cash ledger entry. */
async function markPaid(payoutId, adminId, sessionId, input, guards) {
  assertUuid(payoutId, 'payoutId');
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError('Request body must be an object.');
  }
  const { method, transferReference, paidOn, note, stepUpGrant } = input;
  if (!method || typeof method !== 'string' || !VALID_METHODS.includes(method)) {
    throw new ValidationError('method must be one of bank, easypaisa, or jazzcash.');
  }
  if (!transferReference || typeof transferReference !== 'string') {
    throw new ValidationError('transferReference is required.');
  }
  const trimmedRef = transferReference.trim();
  if (trimmedRef.length < 3 || trimmedRef.length > 100) {
    throw new ValidationError('transferReference must be 3 to 100 characters.');
  }

  validatePaidOn(paidOn);

  let trimmedNote = null;
  if (note !== undefined && note !== null) {
    if (typeof note !== 'string') throw new ValidationError('note must be a string.');
    trimmedNote = note.trim();
    if (trimmedNote.length > 300) throw new ValidationError('note cannot exceed 300 characters.');
  }

  if (!stepUpGrant || typeof stepUpGrant !== 'string') {
    throw new ForbiddenError('A valid step-up grant is required.');
  }

  const result = await db.withTransaction(async (client) => {
    const businessDate = await getBusinessDate(client);
    const { rows: dateCheck } = await client.query(
      `SELECT ($1::date > $2::date) AS is_future,
              ($1::date < $2::date - INTERVAL '90 days') AS is_too_old`,
      [paidOn, businessDate]
    );
    if (dateCheck[0].is_future) {
      throw new ValidationError('paidOn cannot be in the future.');
    }
    if (dateCheck[0].is_too_old) {
      throw new ValidationError('paidOn cannot be older than 90 days.');
    }

    const { payout, payment } = await lockOrderAndPayoutContext(client, payoutId);
    if (payout.status !== 'initiated') {
      throw new ConflictError('Payout is not in initiated status.');
    }
    await assertNoDisputeHold(client, payout.order_id, guards);

    const approvalRequirement = await getApprovalRequirement(client, payout.amount);
    if (!approvalRequirement.valid) {
      throw new ConflictError('Payout approval threshold is invalid.');
    }
    if (approvalRequirement.required && !payout.approved_by) {
      throw new ConflictError('Approval required.');
    }

    await users.consumeStepUpGrantWithClient(client, adminId, sessionId, 'payout.record', stepUpGrant);

    const { rows: updatedRows } = await client.query(
      `UPDATE seller_payouts
       SET status = 'paid',
           method = $1,
           transfer_reference = $2,
           paid_on = $3::date,
           paid_by = $4,
           paid_at = now()
       WHERE id = $5 AND status = 'initiated'
       RETURNING id, order_id, seller_id, attempt, status, amount::text, currency,
                 initiated_by, initiated_at, method, transfer_reference,
                 paid_on, paid_by, paid_at, approved_by, approved_at`,
      [method, trimmedRef, paidOn, adminId, payoutId]
    );
    if (!updatedRows[0]) throw new ConflictError('Payout status changed.');

    await escrowPayments.recordPaidSellerPayoutLedgerEntry(client, {
      orderId: payout.order_id,
      paymentId: payment.id,
      currency: payout.currency,
      amount: payout.amount,
    });

    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_paid',
      orderId: payout.order_id,
      paymentId: payment.id,
      reason: trimmedNote,
      metadata: {
        payoutId,
        attempt: payout.attempt,
        amount: payout.amount,
        currency: payout.currency,
        method,
        transferReference: trimmedRef,
        paidOn,
        note: trimmedNote,
      },
    });

    return updatedRows[0];
  });

  eventBus.emit(events.PAYOUT_PAID, {
    payoutId: result.id,
    orderId: result.order_id,
    sellerId: result.seller_id,
    amount: result.amount,
    currency: result.currency,
    method: result.method,
    transferReference: result.transfer_reference,
    paidOn: dateOnly(result.paid_on),
  });

  return formatPayoutRow(result);
}

/** FR-48: require a different Admin to approve payouts strictly above the configured threshold. */
async function approvePayout(payoutId, adminId, sessionId, input, guards) {
  assertUuid(payoutId, 'payoutId');
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError('Request body must be an object.');
  }
  const { stepUpGrant } = input;
  if (!stepUpGrant || typeof stepUpGrant !== 'string') {
    throw new ForbiddenError('A valid step-up grant is required.');
  }

  const result = await db.withTransaction(async (client) => {
    const { payout, payment } = await lockOrderAndPayoutContext(client, payoutId);
    if (payout.status !== 'initiated') {
      throw new ConflictError('Payout is not in initiated status.');
    }
    await assertNoDisputeHold(client, payout.order_id, guards);
    if (payout.approved_by) {
      throw new ConflictError('Payout has already been approved.');
    }
    if (adminId === payout.initiated_by) {
      throw new ForbiddenError('The Admin who initiated a payout cannot approve it.');
    }

    const approvalRequirement = await getApprovalRequirement(client, payout.amount);
    if (!approvalRequirement.valid) {
      throw new ConflictError('Payout approval threshold is invalid.');
    }
    if (!approvalRequirement.required) {
      throw new ConflictError('Approval not required.');
    }

    await users.consumeStepUpGrantWithClient(client, adminId, sessionId, 'payout.approve', stepUpGrant);

    const { rows: updatedRows } = await client.query(
      `UPDATE seller_payouts
       SET approved_by = $1, approved_at = now()
       WHERE id = $2 AND status = 'initiated' AND approved_by IS NULL
       RETURNING id, order_id, seller_id, attempt, status, amount::text, currency,
                 initiated_by, initiated_at, approved_by, approved_at`,
      [adminId, payoutId]
    );
    if (!updatedRows[0]) throw new ConflictError('Payout approval status changed.');

    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_approved',
      orderId: payout.order_id,
      paymentId: payment.id,
      metadata: {
        payoutId,
        attempt: payout.attempt,
        amount: payout.amount,
        currency: payout.currency,
      },
    });

    return updatedRows[0];
  });

  return formatPayoutRow(result);
}

/** FR-48: record an initiated payout as failed without writing a ledger entry. */
async function markFailed(payoutId, adminId, sessionId, input) {
  assertUuid(payoutId, 'payoutId');
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError('Request body must be an object.');
  }
  const { reason, stepUpGrant } = input;
  if (!reason || typeof reason !== 'string') {
    throw new ValidationError('reason is required.');
  }
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 3 || trimmedReason.length > 300) {
    throw new ValidationError('reason must be 3 to 300 characters.');
  }
  if (!stepUpGrant || typeof stepUpGrant !== 'string') {
    throw new ForbiddenError('A valid step-up grant is required.');
  }

  const result = await db.withTransaction(async (client) => {
    const { payout, payment } = await lockOrderAndPayoutContext(client, payoutId);
    if (payout.status !== 'initiated') {
      throw new ConflictError('Payout is not in initiated status.');
    }

    await users.consumeStepUpGrantWithClient(client, adminId, sessionId, 'payout.record', stepUpGrant);

    const { rows: updatedRows } = await client.query(
      `UPDATE seller_payouts
       SET status = 'failed',
           failure_reason = $1,
           failed_by = $2,
           failed_at = now()
       WHERE id = $3 AND status = 'initiated'
       RETURNING id, order_id, seller_id, attempt, status, amount::text, currency,
                 initiated_by, initiated_at, failure_reason, failed_by, failed_at`,
      [trimmedReason, adminId, payoutId]
    );
    if (!updatedRows[0]) throw new ConflictError('Payout status changed.');

    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_failed',
      orderId: payout.order_id,
      paymentId: payment.id,
      reason: trimmedReason,
      metadata: {
        payoutId,
        attempt: payout.attempt,
        reason: trimmedReason,
      },
    });

    return updatedRows[0];
  });

  eventBus.emit(events.PAYOUT_FAILED, {
    payoutId: result.id,
    orderId: result.order_id,
    sellerId: result.seller_id,
    amount: result.amount,
    currency: result.currency,
  });

  return formatPayoutRow(result);
}

/** FR-48: retry a failed payout creating attempt + 1 as initiated. */
async function retryPayout(payoutId, adminId, sessionId, input, guards) {
  assertUuid(payoutId, 'payoutId');
  const stepUpGrant = input?.stepUpGrant;
  if (!stepUpGrant || typeof stepUpGrant !== 'string') {
    throw new ForbiddenError('A valid step-up grant is required.');
  }

  const result = await db.withTransaction(async (client) => {
    const { payout, payment } = await lockOrderAndPayoutContext(client, payoutId);
    if (payout.status !== 'failed') {
      throw new ConflictError('Only a failed payout can be retried.');
    }
    await assertNoDisputeHold(client, payout.order_id, guards);

    const { rows: activeSiblings } = await client.query(
      `SELECT id, status FROM seller_payouts
       WHERE order_id = $1 AND status IN ('initiated', 'paid')`,
      [payout.order_id]
    );
    if (activeSiblings.length > 0) {
      throw new ConflictError('An active or paid payout already exists for this order.');
    }

    const { rows: maxRows } = await client.query(
      'SELECT COALESCE(MAX(attempt), 0) AS max_attempt FROM seller_payouts WHERE order_id = $1',
      [payout.order_id]
    );
    const nextAttempt = Number(maxRows[0].max_attempt) + 1;

    await users.consumeStepUpGrantWithClient(client, adminId, sessionId, 'payout.record', stepUpGrant);

    const { rows: newPayoutRows } = await client.query(
      `INSERT INTO seller_payouts
         (order_id, seller_id, attempt, status, amount, currency, initiated_by)
       VALUES ($1, $2, $3, 'initiated', $4::numeric, $5, $6)
       RETURNING id, order_id, seller_id, attempt, status, amount::text, currency,
                 initiated_by, initiated_at`,
      [payout.order_id, payout.seller_id, nextAttempt, payout.amount, payout.currency, adminId]
    );

    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_retried',
      orderId: payout.order_id,
      paymentId: payment.id,
      metadata: {
        previousPayoutId: payoutId,
        newPayoutId: newPayoutRows[0].id,
        attempt: nextAttempt,
      },
    });

    return newPayoutRows[0];
  });

  return formatPayoutRow(result);
}

/** FR-49: return the latest payout snapshot for each seller order in a single lookup. */
async function getSellerOrderPayoutSummaries(orderIds) {
  if (!Array.isArray(orderIds)) {
    throw new ValidationError('orderIds must be an array of UUIDs.');
  }
  if (orderIds.length === 0) return [];
  if (orderIds.length > 50) {
    throw new ValidationError('orderIds must contain at most 50 UUIDs.');
  }
  for (const orderId of orderIds) {
    if (typeof orderId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) {
      throw new ValidationError('Each orderId must be a valid UUID.');
    }
  }

  const { rows } = await db.read(
    `SELECT DISTINCT ON (order_id)
        id, order_id, status, amount::text AS amount, currency,
        method, transfer_reference AS transfer_reference, paid_on,
        proof_key, proof_uploaded_at
     FROM seller_payouts
     WHERE order_id = ANY($1::uuid[])
     ORDER BY order_id, attempt DESC, initiated_at DESC, id DESC`,
    [orderIds]
  );

  return rows.map((row) => ({
    orderId: row.order_id,
    status: row.status,
    amount: row.amount,
    currency: row.currency,
    payoutId: row.status === 'paid' ? row.id : null,
    method: row.status === 'paid' ? row.method : null,
    transferReference: row.status === 'paid' ? row.transfer_reference : null,
    paidOn: row.status === 'paid' ? dateOnly(row.paid_on) : null,
    hasProof: row.status === 'paid' && Boolean(row.proof_key),
    proofUploadedAt: row.status === 'paid' ? row.proof_uploaded_at || null : null,
  }));
}

/** FR-48: reveal seller payout details only after a one-use, order-bound step-up grant. */
async function revealSellerPayoutDetails(adminId, sessionId, input, getReservationOrderHold, guards) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some((key) => !['sellerId', 'orderId', 'stepUpGrant'].includes(key))) {
    throw new ValidationError('Only sellerId, orderId, and stepUpGrant are accepted.');
  }
  const { sellerId, orderId, stepUpGrant } = input;
  assertUuid(sellerId, 'sellerId');
  assertUuid(orderId, 'orderId');
  if (typeof stepUpGrant !== 'string' || !stepUpGrant) {
    throw new ForbiddenError('A valid step-up grant is required.', 'step_up_required');
  }

  return db.withTransaction(async (client) => {
    await assertPayoutActionableForDetails(client, {
      sellerId,
      orderId,
      payoutStatus: 'initiated',
      getReservationOrderHold,
      guards,
    });
    const details = await users.getAdminSellerPayoutDetails(client, sellerId);
    await users.consumeStepUpGrantWithClient(client, adminId, sessionId, 'payout.reveal', stepUpGrant);
    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_details_revealed',
      orderId,
      metadata: { sellerId },
    });
    return { sellerId, orderId, ...details };
  });
}

/** FR-48: attach exactly one re-encoded proof image to an actionable paid payout. */
async function addPayoutProof(payoutId, adminId, proof, getReservationOrderHold, guards) {
  assertUuid(payoutId, 'payoutId');
  if (!proof || typeof proof !== 'object' || Array.isArray(proof) ||
      typeof proof.key !== 'string' || !/^[a-f0-9]{2}\/[a-f0-9]{64}\/proof$/i.test(proof.key) ||
      proof.contentType !== 'image/webp') {
    throw new ValidationError('A validated transfer proof image is required.');
  }

  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id, order_id, seller_id, status, proof_key
         FROM seller_payouts
        WHERE id = $1
        FOR UPDATE`,
      [payoutId]
    );
    const payout = rows[0];
    if (!payout) throw new NotFoundError('seller_payout', payoutId);
    if (payout.status !== 'paid') throw new ConflictError('Proof can only be added to a paid payout.');
    if (payout.proof_key) throw new ConflictError('Transfer proof has already been uploaded.');

    await assertPayoutActionableForDetails(client, {
      sellerId: payout.seller_id,
      orderId: payout.order_id,
      payoutStatus: 'paid',
      getReservationOrderHold,
      guards,
    });
    const { rows: updatedRows } = await client.query(
      `UPDATE seller_payouts
          SET proof_key = $2,
              proof_content_type = 'image/webp',
              proof_uploaded_by = $3,
              proof_uploaded_at = now()
        WHERE id = $1 AND status = 'paid' AND proof_key IS NULL
        RETURNING proof_uploaded_at`,
      [payoutId, proof.key, adminId]
    );
    if (!updatedRows[0]) throw new ConflictError('Transfer proof has already been uploaded.');
    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_proof_added',
      orderId: payout.order_id,
      metadata: { payoutId, contentType: 'image/webp' },
    });
    return { payoutId, hasProof: true, proofUploadedAt: updatedRows[0].proof_uploaded_at };
  });
}

/** FR-48: return only the caller's paid payouts in newest-first pages of 20. */
async function listOwnPaidPayouts(sellerId, query = {}) {
  assertUuid(sellerId, 'sellerId');
  const before = query?.before;
  let cursor = null;
  if (before !== undefined && before !== null && before !== '') {
    assertUuid(before, 'before');
    const { rows } = await db.query(
      `SELECT paid_at, id
         FROM seller_payouts
        WHERE id = $1 AND seller_id = $2 AND status = 'paid'`,
      [before, sellerId]
    );
    if (!rows[0]) throw new ValidationError('before must identify one of your paid payouts.');
    cursor = rows[0];
  }

  const values = [sellerId];
  let cursorCondition = '';
  if (cursor) {
    values.push(cursor.paid_at, cursor.id);
    cursorCondition = `AND (p.paid_at, p.id) < ($2::timestamptz, $3::uuid)`;
  }
  values.push(21);
  const { rows } = await db.query(
    `SELECT p.id, p.order_id, p.amount::text AS amount, p.currency,
          p.order_id::text AS order_ref, p.method, p.transfer_reference, p.paid_on,
            p.proof_key IS NOT NULL AS has_proof
       FROM seller_payouts p
      WHERE p.seller_id = $1 AND p.status = 'paid' ${cursorCondition}
      ORDER BY p.paid_at DESC, p.id DESC
      LIMIT $${values.length}`,
    values
  );
  const hasMore = rows.length > 20;
  const page = rows.slice(0, 20).map((row) => ({
    payoutId: row.id,
    orderId: row.order_id,
    orderRef: row.order_ref,
    amount: row.amount,
    currency: row.currency,
    method: row.method,
    transferReference: row.transfer_reference,
    paidOn: dateOnly(row.paid_on),
    hasProof: Boolean(row.has_proof),
  }));
  return {
    payouts: page,
    nextBefore: hasMore ? page[page.length - 1].payoutId : null,
  };
}

/** FR-48: resolve a proof only for the seller who owns the paid payout. */
async function getOwnPayoutProof(sellerId, payoutId) {
  assertUuid(sellerId, 'sellerId');
  assertUuid(payoutId, 'payoutId');
  const { rows } = await db.query(
    `SELECT proof_key, proof_content_type
       FROM seller_payouts
      WHERE id = $1 AND seller_id = $2 AND status = 'paid'
        AND proof_key IS NOT NULL`,
    [payoutId, sellerId]
  );
  if (!rows[0]) throw new NotFoundError('payout proof', 'unavailable');
  return { key: rows[0].proof_key, contentType: rows[0].proof_content_type };
}

/** FR-48: list seller payouts with optional status filter and limit. */
async function listSellerPayouts(query = {}) {
  let statusFilter = null;
  if (query.status !== undefined && query.status !== null && query.status !== '') {
    if (!['initiated', 'paid', 'failed'].includes(query.status)) {
      throw new ValidationError('status must be initiated, paid, or failed.');
    }
    statusFilter = query.status;
  }
  let limit = 20;
  if (query.limit !== undefined && query.limit !== null && query.limit !== '') {
    const parsedLimit = Number(query.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
      throw new ValidationError('limit must be a positive integer.');
    }
    limit = Math.min(parsedLimit, 100);
  }
  let offset = 0;
  if (query.offset !== undefined && query.offset !== null && query.offset !== '') {
    const parsedOffset = Number(query.offset);
    if (!Number.isSafeInteger(parsedOffset) || parsedOffset < 0) {
      throw new ValidationError('offset must be a non-negative integer.');
    }
    offset = parsedOffset;
  }
  const oldestFirst = query.sort === 'oldest';
  if (query.sort !== undefined && query.sort !== '' && !oldestFirst) {
    throw new ValidationError('sort must be oldest.');
  }
  if (oldestFirst && statusFilter !== 'initiated') {
    throw new ValidationError('sort=oldest is only available for initiated payouts.');
  }

  const threshold = await getPayoutApprovalThreshold();
  const values = [threshold];
  let sql = `
    SELECT seller_payouts.id, seller_payouts.order_id, seller_payouts.seller_id,
           seller_payouts.attempt, seller_payouts.status, seller_payouts.amount::text,
           seller_payouts.currency, seller_payouts.initiated_by,
           seller_payouts.initiated_at, seller_payouts.method, seller_payouts.transfer_reference,
           seller_payouts.paid_on, seller_payouts.paid_by, seller_payouts.paid_at,
           seller_payouts.approved_by, seller_payouts.approved_at,
           seller_payouts.failure_reason, seller_payouts.failed_by, seller_payouts.failed_at,
           COALESCE(NULLIF(BTRIM(seller_profiles.display_alias), ''), users.full_name) AS seller_name,
           seller_profiles.payout_method AS seller_method,
           seller_profiles.payout_last4 AS seller_last4,
           CASE
             WHEN $1::text IS NULL THEN true
             WHEN $1::text ~ '${NUMERIC_SETTING_PATTERN}' THEN
               CASE WHEN $1::numeric > 0 THEN seller_payouts.amount::numeric > $1::numeric ELSE true END
             ELSE true
           END AS requires_approval,
           (
             EXISTS (
               SELECT 1 FROM payout_holds hold
               WHERE hold.order_id = seller_payouts.order_id
                 AND hold.state = 'paused_for_dispute'
             )
             OR EXISTS (
               SELECT 1 FROM disputes dispute
               WHERE dispute.order_id = seller_payouts.order_id
                 AND dispute.status IN ('open', 'seller_responded')
             )
           ) AS dispute_hold
    FROM seller_payouts
    JOIN users ON users.id = seller_payouts.seller_id
    LEFT JOIN seller_profiles ON seller_profiles.user_id = seller_payouts.seller_id
  `;
  if (statusFilter) {
    values.push(statusFilter);
    sql += ` WHERE seller_payouts.status = $${values.length}`;
  }
  values.push(limit);
  const limitParameter = values.length;
  values.push(offset);
  sql += ` ORDER BY seller_payouts.initiated_at ${oldestFirst ? 'ASC' : 'DESC'}, seller_payouts.id ${oldestFirst ? 'ASC' : 'DESC'} LIMIT $${limitParameter} OFFSET $${values.length}`;

  // cross-module read: payout_holds (payout.service.js), disputes (disputes.service.js), users and seller_profiles (users.service.js); batched Admin list view.
  let rows;
  let summary = null;
  if (statusFilter === 'initiated' && oldestFirst) {
    const result = await db.withTransaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const { rows: summaryRows } = await client.query(
        `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::text AS amount
         FROM seller_payouts WHERE status = 'initiated'`
      );
      const { rows: payoutRows } = await client.query(sql, values);
      return { summary: summaryRows[0], rows: payoutRows };
    });
    rows = result.rows;
    summary = result.summary;
  } else {
    ({ rows } = await db.query(sql, values));
  }
  const payouts = rows.map(formatPayoutRow);
  const nextOffset = summary
    ? (offset + payouts.length < summary.count ? offset + payouts.length : null)
    : (payouts.length === limit ? offset + payouts.length : null);
  return {
    payouts,
    ...(oldestFirst ? { nextOffset } : {}),
    ...(summary ? { summary: { count: summary.count, amount: summary.amount } } : {}),
  };
}

/** FR-48, FR-69: get payout details and dispute-hold status without seller account data. */
async function getSellerPayout(payoutId, getDisputeHoldStatus, getReservationOrderHold) {
  assertUuid(payoutId, 'payoutId');
  if (typeof getDisputeHoldStatus !== 'function') {
    throw new TypeError('The payout hold owner is required to read dispute status.');
  }
  if (typeof getReservationOrderHold !== 'function') {
    throw new TypeError('The payout hold owner is required to read payout state.');
  }
  const threshold = await getPayoutApprovalThreshold();
  const { rows } = await db.query(
    `SELECT id, order_id, seller_id, attempt, status,
            amount::text, currency, initiated_by,
            initiated_at, method, transfer_reference,
            paid_on, paid_by, paid_at,
            proof_key, proof_content_type, proof_uploaded_at,
            failure_reason, failed_by, failed_at,
            CASE
              WHEN $2::text IS NULL THEN true
              WHEN $2::text ~ '${NUMERIC_SETTING_PATTERN}' THEN
                CASE WHEN $2::numeric > 0 THEN amount::numeric > $2::numeric ELSE true END
              ELSE true
            END AS requires_approval
     FROM seller_payouts
     WHERE id = $1`,
    [payoutId, threshold]
  );
  if (!rows[0]) throw new NotFoundError('seller_payout', payoutId);
  const row = rows[0];
  const [disputeHold, order, hold, sellerPayoutDetails] = await Promise.all([
    getDisputeHoldStatus(row.order_id),
    orders.getAdminReservationOrderContext(row.order_id),
    getReservationOrderHold(db, row.order_id),
    users.getAdminSellerPayoutSummary(row.seller_id),
  ]);
  if (!order) throw new NotFoundError('order', row.order_id);
  const [reservation, parties] = await Promise.all([
    reservations.getAdminOrderReservationSnapshot(order.reservation_id),
    users.getAdminOrderParties(order.buyer_id, order.seller_id),
  ]);
  const refundStatus = await escrowPayments.getPayoutRefundStatus(
    db,
    row.order_id,
    reservation.amounts.itemPrice
  );
  const payoutActionable = order.status === 'completed' && Boolean(order.delivered_at) &&
    hold.state === 'released' && !disputeHold &&
    !refundStatus.hasOpenRefund && !refundStatus.fullyRefunded && !refundStatus.itemFullyRefunded;
  return {
    ...formatPayoutRow({ ...row, dispute_hold: disputeHold }),
    sellerPayoutDetails,
    parties,
    canRevealDetails: row.status === 'initiated' && payoutActionable &&
      sellerPayoutDetails.configured && !sellerPayoutDetails.needsUpdate,
    canUploadProof: row.status === 'paid' && payoutActionable && !row.proof_key,
  };
}

/** FR-68: validate a contact reveal against either party of the payout's linked order. */
async function getAdminContactContext(client, payoutId, userId) {
  const { rows } = await client.query(
    'SELECT order_id, seller_id FROM seller_payouts WHERE id = $1::uuid',
    [payoutId]
  );
  if (!rows[0]) return null;
  const orderContext = await orders.getAdminContactContext(client, rows[0].order_id, userId);
  return orderContext?.sellerId === rows[0].seller_id ? orderContext : null;
}

/** FR-48: export a capped, step-up-protected payout CSV without account details. */
async function exportSellerPayoutsCsv(adminId, sessionId, filters) {
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) {
    throw new ValidationError('Export filters must be an object.');
  }
  const { status, from, to, stepUpGrant } = filters;
  let statusFilter = null;
  if (status !== undefined && status !== null && status !== '') {
    if (!['initiated', 'paid', 'failed'].includes(status)) {
      throw new ValidationError('status must be initiated, paid, or failed.');
    }
    statusFilter = status;
  }

  const fromFilter = from === undefined || from === null || from === ''
    ? null
    : validateExportDate(from, 'from');
  const toFilter = to === undefined || to === null || to === ''
    ? null
    : validateExportDate(to, 'to');
  if (fromFilter && toFilter && fromFilter > toFilter) {
    throw new ValidationError('from must be on or before to.');
  }
  if (!stepUpGrant || typeof stepUpGrant !== 'string') {
    throw new ForbiddenError('A valid step-up grant is required.');
  }

  const values = [];
  const conditions = [];
  if (statusFilter) {
    values.push(statusFilter);
    conditions.push(`status = $${values.length}`);
  }
  if (fromFilter) {
    values.push(fromFilter);
    conditions.push(`initiated_at >= ($${values.length}::date::timestamp AT TIME ZONE 'Asia/Karachi')`);
  }
  if (toFilter) {
    values.push(toFilter);
    conditions.push(`initiated_at < (($${values.length}::date + INTERVAL '1 day') AT TIME ZONE 'Asia/Karachi')`);
  }
  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  return db.withTransaction(async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const { rows: countRows } = await client.query(
      `SELECT COUNT(*) AS row_count FROM seller_payouts ${whereClause}`,
      values
    );
    const rowCount = Number(countRows[0].row_count);
    if (rowCount > MAX_PAYOUT_EXPORT_ROWS) {
      throw new ValidationError('Payout export exceeds 5000 rows; use a narrower date range or filters.');
    }

    await users.consumeStepUpGrantWithClient(client, adminId, sessionId, 'payout.export', stepUpGrant);

    const { rows } = await client.query(
      `SELECT id, order_id, seller_id, attempt, status, amount::text, currency,
              method, transfer_reference, initiated_at, paid_on, paid_at
       FROM seller_payouts
       ${whereClause}
       ORDER BY initiated_at, id`,
      values
    );
    const csvRows = [
      PAYOUT_EXPORT_HEADERS.join(','),
      ...rows.map((row) => [
        csvCell(row.id),
        csvCell(row.order_id),
        csvCell(row.seller_id),
        csvCell(row.attempt),
        csvCell(row.status),
        csvCell(row.amount),
        csvCell(row.currency),
        csvCell(row.method),
        csvCell(row.transfer_reference),
        csvCell(formatPakistanDateTime(row.initiated_at)),
        csvCell(utcIsoValue(row.initiated_at)),
        csvCell(formatPakistanDate(row.paid_on)),
        csvCell(dateOnly(row.paid_on)),
        csvCell(formatPakistanDateTime(row.paid_at)),
        csvCell(utcIsoValue(row.paid_at)),
      ].join(',')),
    ];

    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'seller_payout_exported',
      metadata: {
        status: statusFilter,
        from: fromFilter,
        to: toFilter,
        rowCount,
      },
    });

    return csvRows.join('\r\n');
  });
}

/** FR-88: any initiated or failed payout remains an outstanding seller obligation. */
async function hasUnpaidAccountDeletionPayout(client, userId) {
  const { rows } = await client.query(
    `SELECT 1 FROM seller_payouts
     WHERE seller_id = $1::uuid AND status <> 'paid'
     LIMIT 1`,
    [userId]
  );
  return rows.length > 0;
}

module.exports = {
  createInitiatedPayout,
  getOrderPayoutStatus,
  getBusinessDate,
  failInitiatedPayoutForDispute,
  failInitiatedPayoutForLostDelivery,
  failInitiatedPayoutForReturn,
  failInitiatedPayoutForChargeback,
  getSellerOrderPayoutSummaries,
  revealSellerPayoutDetails,
  addPayoutProof,
  listOwnPaidPayouts,
  getOwnPayoutProof,
  markPaid,
  approvePayout,
  markFailed,
  retryPayout,
  listSellerPayouts,
  getSellerPayout,
  getAdminContactContext,
  getAdminSalesReport,
  exportAdminSalesReportCsv,
  exportSellerPayoutsCsv,
  csvCell,
  dateOnly,
  MAX_PAYOUT_EXPORT_ROWS,
  hasUnpaidAccountDeletionPayout,
};
