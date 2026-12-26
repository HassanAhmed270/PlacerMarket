const { Router } = require('express');

const router = Router();

const routeMounts = [
  ['/config', require('./config.routes')],
  ['/delivery-cities', require('./deliveryCities.routes')],
  ['/users', require('./users.routes')],
  ['/catalog', require('./catalog.routes')],
  ['/listings', require('./listings.routes')],
  ['/listings', require('./reservations.routes')],
  ['/media', require('./media.routes')],
  ['/discovery', require('./discovery.routes')],
  ['/reviews', require('./reviews.routes')],
  ['/negotiation', require('./negotiation.routes')],
  ['/team-messages', require('./teamMessages.routes')],
  ['/orders', require('./escrowPayments.routes')],
  ['/orders', require('./orders.routes')],
  ['/payments', require('./payments.routes')],
  ['/delivery', require('./delivery.routes')],
  ['/disputes', require('./disputes.routes')],
  ['/returns', require('./returnRequests.routes')],
  ['/payout', require('./payout.routes')],
  ['/settlement', require('./settlement.routes')],
  ['/notifications', require('./notifications.routes')],
  ['/admin', require('./admin.routes')],
];

for (const [mountPath, route] of routeMounts) router.use(mountPath, route);

module.exports = router;
module.exports.routeMounts = routeMounts;
