import { navigationFor } from './navigation.js'

export function visibleAdminLinks(role) {
  return navigationFor({ authenticated: true, role }).adminGroups.flatMap((group) => group.links)
}
