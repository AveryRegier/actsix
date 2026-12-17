const MAX_SUPPORT_LINKS = 10;
const MAX_LABEL_LENGTH = 80;
const MAX_URL_LENGTH = 2048;

export function collectSupportLinksFromMembers(members) {
  if (!Array.isArray(members)) return [];

  return members.flatMap(member => {
    if (!member || !Array.isArray(member.supportLinks)) return [];
    return member.supportLinks.map(link => ({
      ...link,
      memberId: member._id,
      memberFirstName: member.firstName
    }));
  });
}

export function getHouseholdSummaryMembers(members, householdId) {
  const allMembers = Array.isArray(members)
    ? members.filter(member => member?.householdId === householdId)
    : [];

  return {
    members: allMembers.filter(member => !member.tags?.includes('deceased')),
    supportLinks: collectSupportLinksFromMembers(allMembers)
  };
}

export function normalizeSupportLinks(supportLinks) {
  if (!Array.isArray(supportLinks)) {
    return { error: 'supportLinks must be an array' };
  }
  if (supportLinks.length > MAX_SUPPORT_LINKS) {
    return { error: `supportLinks cannot contain more than ${MAX_SUPPORT_LINKS} links` };
  }

  const normalized = [];
  for (let index = 0; index < supportLinks.length; index += 1) {
    const link = supportLinks[index];
    if (!link || typeof link !== 'object' || Array.isArray(link)) {
      return { error: `supportLinks[${index}] must be an object` };
    }

    const label = typeof link.label === 'string' ? link.label.trim() : '';
    const rawUrl = typeof link.url === 'string' ? link.url.trim() : '';
    if (!label) {
      return { error: `supportLinks[${index}].label is required` };
    }
    if (label.length > MAX_LABEL_LENGTH) {
      return { error: `supportLinks[${index}].label must be ${MAX_LABEL_LENGTH} characters or fewer` };
    }
    if (!rawUrl) {
      return { error: `supportLinks[${index}].url is required` };
    }
    if (rawUrl.length > MAX_URL_LENGTH) {
      return { error: `supportLinks[${index}].url must be ${MAX_URL_LENGTH} characters or fewer` };
    }

    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      return { error: `supportLinks[${index}].url must be a valid URL` };
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
      return { error: `supportLinks[${index}].url must use http or https` };
    }

    normalized.push({ label, url: url.href });
  }

  return { value: normalized };
}
