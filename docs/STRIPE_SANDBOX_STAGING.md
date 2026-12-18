# Stripe Sandbox Staging

This branch is a throw-away Stripe TEST-MODE prototype for staging validation.
It must never be merged into main.

## Environment variables

- `PAYMENT_GATEWAY_PROVIDER`
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `STRIPE_API_BASE`
- `PAYMENT_WEBHOOK_URL`
- `PUBLIC_BASE_URL`
- `PAYMENTS_ENABLED`

## Required behavior

Set `PAYMENT_GATEWAY_PROVIDER` to `stripe`.
Only a test secret beginning with `sk_test_` is accepted.
The webhook secret must begin with `whsec_`.
`STRIPE_API_BASE` is optional and defaults to Stripe's HTTPS API.

## Rollback

Remove the Stripe environment variables.
Set `PAYMENT_GATEWAY_PROVIDER` to the previous provider.
Redeploy the previous production branch or commit.
Delete the `review/stripe-sandbox` branch locally and remotely after validation.
Do not run any Stripe prototype migration on the production database.
