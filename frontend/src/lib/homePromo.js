export function getHomeSellerPromo(user) {
  if (!user) {
    return {
      message: 'Sign in to create listings and manage your seller workspace.',
      href: '/register',
      label: 'Join Poshaak',
    }
  }
  if (user.role === 'seller') return { href: '/seller', label: 'Seller dashboard' }
  if (user.role === 'buyer') return { href: '/sell', label: 'Sell with us' }
  return null
}
