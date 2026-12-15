const { Router } = require('express');
const listingRevisions = require('../modules/listingRevisions.service');

const router = Router();

router.get('/features', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=60').json({
    listingRevisions: listingRevisions.isEnabled(),
    payments: process.env.PAYMENTS_ENABLED === '1',
  });
});

module.exports = router;
