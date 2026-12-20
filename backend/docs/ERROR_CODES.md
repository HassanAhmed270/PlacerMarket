# Backend error codes

| Code | When it occurs | Plain-language meaning |
|---|---|---|
| `auth_required` | Login is required or the access or refresh session expired. | Sign in again to continue. |
| `invalid_credentials` | Email, password, login code, or verification credentials are wrong or expired. | The sign-in or verification details are incorrect. |
| `email_not_verified` | A high-value listing requires a verified email. | Verify the account email before continuing. |
| `rate_limited` | An auth, search, account, payment, or other rate limit was exceeded. | Too many attempts; wait before trying again. |
| `not_allowed` | The user is not allowed to perform this action or access this resource. | This action is not permitted for the current account. |
| `step_up_required` | A security-sensitive action requires a valid step-up grant or authenticator. | Complete security verification and try again. |
| `listing_unavailable` | A listing is sold, reserved, paused, removed, or otherwise unavailable. | The listing cannot be used right now. |
| `listing_not_found` | A listing id or listing route does not identify an available listing. | The listing could not be found. |
| `order_not_found` | An order id does not identify an existing order. | The order could not be found. |
| `payments_disabled` | The payment feature is disabled by configuration. | Payments are temporarily unavailable. |
| `payment_pending` | The order payment is already pending or has succeeded. | Wait for the current payment state to finish. |
| `already_exists` | A duplicate account, reservation, favorite, dispute, refund, or review already exists. | The same item or action already exists. |
| `validation_failed` | Required fields or request values are invalid. | Check the supplied information and try again. |
| `upload_rejected` | An image has a bad type, size, dimensions, slot, or processing result. | The photo could not be accepted. |
| `seller_not_approved` | A seller action requires an approved seller account. | Seller approval is required before continuing. |
| `reservation_expired` | A reservation or manual refund request has expired. | The reservation or request is no longer valid. |
| `dispute_window_closed` | The dispute, return, or review complaint window has closed. | The time allowed for this action has ended. |
| `refund_not_allowed` | A refund exceeds the refundable balance or is not eligible. | A refund cannot be issued for this request. |
| `delivery_unavailable` | Delivery is not available for the selected city or address. | Delivery cannot be arranged for this location. |
| `link_expired` | A password-reset or account link is invalid or expired. | The link is no longer valid; request a new one. |

Additional stable codes used by adapter and infrastructure paths:

| Code | When it occurs | Plain-language meaning |
|---|---|---|
| `not_found` | A non-listing, non-order entity is missing. | The requested item could not be found. |
| `busy_try_again` | A database deadlock or lock conflict requires a retry. | The system is busy; try again shortly. |
| `payment_provider_not_configured` | The payment provider has no usable server configuration. | Payments cannot be started right now. |
| `payment_gateway_unavailable` | The payment gateway is temporarily unavailable. | The payment service is temporarily unavailable. |
