import { getLogger } from '../util/logger.js';
import { safeCollectionFind, safeCollectionFindOne, safeCollectionInsert, safeCollectionUpdate, getCache, setCache, deleteCache } from '../util/helpers.js';
import { verifyRole } from '../auth/auth.js';
import { getHouseholdSummaryMembers } from '../util/support-links.js';

const VALID_CONTACT_TYPES = ['phone', 'visit', 'church', 'text', 'voicemail', 'note'];

function normalizeIdList(value) {
  const values = Array.isArray(value) ? value : [value];
  return [...new Set(values.filter(v => v !== null && v !== undefined && String(v).trim() !== '').map(v => String(v).trim()))];
}

function normalizeContactDate(rawValue) {
  if (typeof rawValue !== 'string') {
    return null;
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    return null;
  }

  // Keep plain date values timezone-safe by pinning noon local time.
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = new Date(`${trimmed}T12:00:00`);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function normalizeContactPayload(body, recorderId) {
  const missingFields = [];
  const memberIds = normalizeIdList(body.memberId);
  const contactType = typeof body.contactType === 'string' ? body.contactType.trim().toLowerCase() : '';
  const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
  const contactDate = normalizeContactDate(body.contactDate);
  const householdId = typeof body.householdId === 'string' ? body.householdId.trim() : '';
  const isNote = contactType === 'note';
  const deaconIds = isNote && recorderId
    ? [String(recorderId)]
    : normalizeIdList(body.deaconId);

  if (!isNote && memberIds.length === 0) {
    missingFields.push('memberId');
  }
  if (!isNote && deaconIds.length === 0) {
    missingFields.push('deaconId');
  }
  if (isNote && !householdId) {
    missingFields.push('householdId');
  }
  if (isNote && !recorderId) {
    missingFields.push('recordedBy');
  }
  if (!contactType) {
    missingFields.push('contactType');
  }
  if (!summary) {
    missingFields.push('summary');
  }
  if (!contactDate) {
    missingFields.push('contactDate');
  }

  if (missingFields.length > 0) {
    return { error: `Missing required field(s): ${missingFields.join(', ')}` };
  }

  if (!VALID_CONTACT_TYPES.includes(contactType)) {
    return { error: `Invalid contactType. Must be one of: ${VALID_CONTACT_TYPES.join(', ')}` };
  }

  return {
    data: {
      memberId: memberIds,
      deaconId: deaconIds,
      ...(householdId ? { householdId } : {}),
      contactType,
      summary,
      contactDate,
      followUpRequired: body.followUpRequired === true || body.followUpRequired === 'true'
    }
  };
}

export default function registerContactRoutes(app) {
  /**
   * @route GET /api/contacts
   * @description List all contact logs.
   * @usedByPage None found.
   * @usedByScript None found.
   */
  app.get('/api/contacts', async (c) => {
    if (!verifyRole(c, ['deacon', 'staff'])) {
      return c.json({ error: 'Unauthorized access' }, 403);
    }
    try {
      const contacts = await safeCollectionFind('contacts');
      return c.json({ contacts, count: contacts.length });
    } catch (error) {
      getLogger().error(error, 'Error fetching contacts:');
      return c.json({ error: 'Failed to fetch contacts', message: error.message }, 500);
    }
  });

  /**
   * @route GET /api/contacts/needs
   * @description List members needing follow-up based on recency and follow-up flags.
   * @usedByPage None found.
   * @usedByScript None found.
   */
  app.get('/api/contacts/needs', async (c) => {
    if (!verifyRole(c, ['deacon', 'staff'])) {
      return c.json({ error: 'Unauthorized access' }, 403);
    }
    try {
      const contacts = await safeCollectionFind('contacts', {
        $groupBy: '$memberId',
        $set: {
          memberId: '$memberId',
          lastContactDate: { $max: '$contactDate' },
          followUpRequired: { $last: '$followUpRequired' }
        }
      }).filter(c => c.createdAt && (new Date(c.createdAt) < new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) || c.followUpRequired));
      
      // all these memberIds must have current deacon assignments
      const assignments = await safeCollectionFind('assignments', { isActive: true });
      const assignedHouseholdIds = Array.from(new Set(assignments.map(a => a.householdId)));
      const members = await safeCollectionFind('members', { _id: { $in: contacts.map(c => c.memberId).flat() }, householdId: { $in: assignedHouseholdIds } });
      const contactsWithAssignments = contacts.filter(c => members.some(m => c.memberId.includes(m._id)));
      
      const contactsWithMembers = contactsWithAssignments.map(contact => {
        const memberDetails = members.filter(m => contact.memberId.includes(m._id));
        return { ...contact, members: memberDetails };
      });
      return c.json({ contacts: contactsWithMembers, count: contactsWithMembers.length });
    } catch (error) {
      getLogger().error(error, 'Error fetching contacts:');
      return c.json({ error: 'Failed to fetch contacts', message: error.message }, 500);
    }
  });

  /**
   * @route GET /api/contacts/:contactId
   * @description Fetch one contact log by id.
    * @usedByPage site/record-contact-page.js
   * @usedByScript None found.
   */
  app.get('/api/contacts/:contactId', async (c) => {
    if (!verifyRole(c, ['deacon', 'staff', 'helper'])) {
      return c.json({ error: 'Unauthorized access' }, 403);
    }

    try {
      const contactId = c.req.param('contactId');
      const contact = await safeCollectionFindOne('contacts', { _id: contactId });
      if (!contact) {
        return c.json({ error: 'Contact not found' }, 404);
      }

      return c.json({ contact });
    } catch (error) {
      getLogger().error(error, 'Error fetching contact by id:');
      return c.json({ error: 'Failed to fetch contact', message: error.message }, 500);
    }
  });

  /**
   * @route POST /api/contacts
   * @description Create a contact log entry.
   * @usedByPage None found.
   * @usedByScript None found.
   */
  app.post('/api/contacts', async (c) => {
    if (!verifyRole(c, ['deacon', 'staff', 'helper'])) {
      return c.json({ error: 'Unauthorized access' }, 403);
    }
    try {
      const body = await c.req.json();
      const normalized = normalizeContactPayload(body, c.req.memberId);
      if (normalized.error) {
        return c.json({ error: 'Validation failed', message: normalized.error }, 400);
      }

      const contactData = {
        ...normalized.data,
        createdAt: new Date().toISOString(),
      };

      const result = await safeCollectionInsert('contacts', contactData);
      return c.json({ message: 'Contact log created successfully', id: result.insertedId, contact: contactData });
    } catch (error) {
      getLogger().error(error, 'Error creating contact log:');
      return c.json({ error: 'Failed to create contact log', message: error.message }, 500);
    }
  });

  /**
   * @route PATCH /api/contacts/:contactId
   * @description Update an existing contact log entry.
   * @usedByPage None found.
   * @usedByScript None found.
   */
  app.patch('/api/contacts/:contactId', async (c) => {
    if (!verifyRole(c, ['deacon', 'staff', 'helper'])) {
      return c.json({ error: 'Unauthorized access' }, 403);
    }

    try {
      const contactId = c.req.param('contactId');
      const body = await c.req.json();

      if (body && body._id && body._id !== contactId) {
        return c.json({ error: 'Validation failed', message: 'Contact id is immutable' }, 400);
      }

      const existing = await safeCollectionFindOne('contacts', { _id: contactId });
      if (!existing) {
        return c.json({ error: 'Contact not found' }, 404);
      }

      const normalized = normalizeContactPayload(body, c.req.memberId);
      if (normalized.error) {
        return c.json({ error: 'Validation failed', message: normalized.error }, 400);
      }

      const updateData = {
        ...normalized.data,
        updatedAt: new Date().toISOString(),
        updatedBy: c.req.memberId || null,
      };

      const updateResult = await safeCollectionUpdate('contacts', { _id: contactId }, { $set: updateData });
      if (!updateResult || updateResult.matchedCount === 0) {
        return c.json({ error: 'Contact not found' }, 404);
      }

      const contact = await safeCollectionFindOne('contacts', { _id: contactId });
      return c.json({ message: 'Contact updated successfully', id: contactId, contact });
    } catch (error) {
      getLogger().error(error, 'Error updating contact log:');
      return c.json({ error: 'Failed to update contact log', message: error.message }, 500);
    }
  });

  /**
   * @route GET /api/households/:householdId/contacts
   * @description List household contact history across all household members.
   * @usedByPage site/household-page.js
   * @usedByScript None found.
   */
  app.get('/api/households/:householdId/contacts', async (c) => {
    if (!verifyRole(c, ['deacon', 'staff', 'elder', 'helper'])) {
      return c.json({ error: 'Unauthorized access' }, 403);
    }
    try {
      const members = await safeCollectionFind('members', { householdId: c.req.param('householdId') });
      const households = await safeCollectionFind('households', { _id: c.req.param('householdId') });
      if (!households || households.length === 0) {
        return c.json({ error: 'Household not found' }, 404);
      }
      const memberIds = members.map(m => m._id);
      const householdId = c.req.param('householdId');
      const contacts = await safeCollectionFind('contacts', {
        $or: [
          { memberId: { $in: memberIds } },
          { householdId }
        ]
      });
      await Promise.all(contacts.map(async element => {
        element.contactedBy = await Promise.all((element.deaconId || []).map(async deaconId => {
          let deacon = await safeCollectionFind('members', { _id: deaconId });
          getLogger().debug('Deacon:', deacon);
          deacon = deacon[0];
          return deacon ? { memberId: deacon._id, firstName: deacon.firstName, lastName: deacon.lastName } : null;
        }));
      }));
      contacts.sort((a, b) => new Date(b.contactDate) - new Date(a.contactDate));
      return c.json({ contacts, count: contacts.length });
    } catch (error) {
      getLogger().error(error, 'Error fetching households:');
      return c.json({ error: 'Failed to fetch households', message: error.message }, 500);
    }
  });

  /**
   * @route OPTIONS /api/reports/summary
   * @description Cache freshness probe for If-Modified-Since/Last-Modified report flow.
   * @usedByPage None found.
   * @usedByScript None found.
   */
  app.options('/api/reports/summary', async (c) => {
    try {
      const cacheDoc = await getCache('reports_summary');
      if (
        cacheDoc &&
        cacheDoc.data &&
        Array.isArray(cacheDoc.data.summary) &&
        !cacheDoc.data.summary.every(item => Array.isArray(item.supportLinks))
      ) {
        await deleteCache('reports_summary');
        return c.text('', 404);
      }
      if (cacheDoc && cacheDoc.updatedAt) {
        const lastModified = new Date(cacheDoc.updatedAt).toUTCString();
        const ifModifiedSince = c.req.header('If-Modified-Since');
        if (ifModifiedSince) {
          const since = new Date(ifModifiedSince);
          if (!isNaN(since.getTime()) && new Date(cacheDoc.updatedAt) <= since) {
            return c.text('', 304);
          }
        }
        c.header('Last-Modified', lastModified);
        return c.text('', 200);
      }
      // Cache doc not present, trigger reload by returning 404 or a special status
      // Client should then call GET to regenerate
      return c.text('', 404);
    } catch (error) {
      return c.text('', 500);
    }
  });

  /**
   * @route GET /api/reports/summary
   * @description Return cached or regenerated household summary report.
   * @usedByPage site/contact-summary-page.js
   * @usedByScript None found.
   */
  app.get('/api/reports/summary', async (c) => {
    if (!verifyRole(c, ['deacon', 'staff', 'elder', 'helper'])) {
      return c.json({ error: 'Unauthorized access' }, 403);
    }
    try {
      // Try to serve cached summary if available
      try {
        const cacheDoc = await getCache('reports_summary');
        if (
          cacheDoc &&
          cacheDoc.data &&
          Array.isArray(cacheDoc.data.summary) &&
          !cacheDoc.data.summary.every(item => Array.isArray(item.supportLinks))
        ) {
          await deleteCache('reports_summary');
        } else if (cacheDoc && cacheDoc.data) {
          const lastModified = new Date(cacheDoc.updatedAt).toUTCString();
          const ifModifiedSince = c.req.header('if-modified-since');
          if (ifModifiedSince) {
            const since = new Date(ifModifiedSince);
            if (!isNaN(since.getTime()) && new Date(cacheDoc.updatedAt) <= since) {
              return c.text('', 304);
            }
          }
          c.header('Last-Modified', lastModified);
          return c.json(cacheDoc.data);
        }
      } catch (cacheErr) {
        getLogger().warn('Failed to read reports cache, will regenerate', cacheErr);
      }
      // Fetch assignments first to know which households to include
      const assignments = await safeCollectionFind('assignments', { isActive: true });
      const householdIds = Array.from(new Set(assignments.map(a => a.householdId)));

      // Fetch households, members and deacons in parallel (members needs householdIds
      // but that's already available). Then fetch contacts once members are available.
      const [households = [], members = [], deacons = []] = await Promise.all([
        safeCollectionFind('households', { _id: { $in: householdIds } }),
        safeCollectionFind('members', { householdId: { $in: householdIds } }),
        safeCollectionFind('members', { tags: { $in: ['deacon', 'deaconess', 'staff', 'helper'] } })
      ]);

      let contacts = await safeCollectionFind('contacts', {
        $or: [
          { memberId: { $in: members.map(m => m._id) } },
          { householdId: { $in: householdIds } }
        ]
      });
      contacts.sort((a, b) => new Date(b.contactDate) - new Date(a.contactDate));
      // if (members && members.length) {
      //   contacts = await safeCollectionFind('contacts', { memberId: { $in: members.map(m => m._id) } }) || [];
      // }
      // contacts = contacts.sort((a, b) => new Date(b.contactDate) - new Date(a.contactDate));
      const summary = households.map(household => {
        const householdSummaryMembers = getHouseholdSummaryMembers(members, household._id);
        const householdMembers = householdSummaryMembers.members;
        const householdMemberIds = householdMembers.map(m => m._id);
        const supportLinks = householdSummaryMembers.supportLinks;
        const assignedDeacons = assignments
          .filter(a => a.householdId === household._id);
        const deaconMembers = deacons.filter(d => assignedDeacons.some(a => a.deaconMemberId === d._id));
        const lastContact = contacts.find(c =>
          c?.householdId === household._id ||
          (Array.isArray(c?.memberId) && c.memberId.some(id => householdMemberIds.includes(id)))
        ) || {};
        const summary = lastContact?.summary || 'No contact logged';
        household.members = householdMembers;
        lastContact.contactedBy = deacons?.filter(d => lastContact?.deaconId?.includes(d._id));
        
        return {
          household,
          // household: {
          //   householdId: '12345',
          //   lastName: 'Doe',
          //   members: [
          //     { memberId: '1', firstName: 'John', lastName: 'Doe' },
          //     { memberId: '2', firstName: 'Jane', lastName: 'Doe' }
          //   ],
          //   address: {
          //     street: '123 Main St',
          //     city: 'Anytown',
          //     state: 'CA',
          //     zipCode: '12345'
          //   },
          //   phone: [{
          //     type: 'home',
          //     number: '555-1234',
          //     firstInitial: 'J'
          //   }]
          // },
          assignedDeacons: deaconMembers,
          supportLinks,
          lastContact,
          // lastContact: {
          //   contactDate: '2023-10-01',
          //   contactType: 'phone',
          //   summary: 'Called to check in',
          //   contactedBy: [{ memberId: '1', firstName: 'John', lastName: 'Doe' }],
          // },
          summary
        };
      });
      // store the entire JSON response in cache for future requests
      try {
        const responseObj = { summary };
        await setCache('reports_summary', responseObj);
      } catch (cacheErr) {
        getLogger().warn('Failed to write reports cache', cacheErr);
      }
      // set Last-Modified header from cache (just set to now)
      c.header('Last-Modified', new Date().toUTCString());
      return c.json({ summary });
    } catch (error) {
      getLogger().error(error, 'Error fetching contact summary:');
      return c.json({ error: 'Failed to fetch contact summary', message: error.message }, 500);
    }
  });
}
