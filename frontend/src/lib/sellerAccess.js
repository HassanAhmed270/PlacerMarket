const SELLER_STUDIO_ROLES = new Set(['seller', 'admin', 'moderator'])

export function canAccessSellerStudio(role) {
  return SELLER_STUDIO_ROLES.has(role)
}

export function getSellerChecklist(me, application) {
  const status = ['pending', 'rejected', 'approved'].includes(application?.status)
    ? application.status
    : 'none'

  return [
    {
      id: 'email',
      complete: me?.emailVerified === true,
      href: '/verify-email',
    },
    {
      id: 'city',
      complete: Boolean(me?.cityId),
      cityName: me?.cityName || '',
      href: '/account#your-city',
    },
    {
      id: 'application',
      status,
      reason: status === 'rejected' ? application?.rejection_reason || '' : '',
      href: '/account#seller-application',
    },
  ]
}
