import { safeCollectionFind } from './helpers.js';

export async function getEventViewerTags(memberId, role) {
  if (!memberId) {
    return [];
  }
  const [member] = await safeCollectionFind('members', { _id: memberId }, { throwOnError: true });
  const tags = Array.isArray(member?.tags) ? member.tags : [];
  if (memberId === 'script-generator' && role && !tags.includes(role)) {
    return [...tags, role];
  }
  return tags;
}

export function canViewEventType(config, tags) {
  if (!config || config.isActive === false) {
    return false;
  }
  return tags.includes('admin')
    || (Array.isArray(config.allowedRoles) && config.allowedRoles.some(role => tags.includes(role)));
}
