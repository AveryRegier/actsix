import { getLogger } from '../util/logger.js';
import { ApiError, handleApiError } from '../util/error.js';
import { safeCollectionFind, safeCollectionInsert, safeCollectionUpdate } from '../util/helpers.js';
import { verifyRole } from '../auth/auth.js';
import { tags } from '../util/tags.js';
import { normalizeSupportLinks } from '../util/support-links.js';
import {
  invalidateMemberAuthSessionCache,
  sessionVersionAfterTagChange
} from '../auth/session-storage.js';
import { bumpAuthRevocationMarker } from '../auth/auth-revocation-marker.js';
import { normalizeEmailAddress } from '../auth/email-normalization.js';

function validationErrorResponse(c, message, statusCode = 400) {
  throw new ApiError(message, statusCode);
  // return c.json({ error: 'Validation failed', message }, statusCode); 
}

function validateTemporaryAddress(temporaryAddress) {
  if (!temporaryAddress) return null;

  const errors = [];
  const isClearRequest = temporaryAddress.isActive === false;

  // locationId is required
  if (!isClearRequest && !temporaryAddress.locationId) {
    errors.push('temporaryAddress.locationId is required');
  }

  // roomNumber is optional but should be string if provided
  if (temporaryAddress.roomNumber !== undefined && typeof temporaryAddress.roomNumber !== 'string') {
    errors.push('temporaryAddress.roomNumber must be a string');
  }

  // startDate is required
  if (!isClearRequest && !temporaryAddress.startDate) {
    errors.push('temporaryAddress.startDate is required');
  } else if (temporaryAddress.startDate) {
    // Validate date format
    const startDate = new Date(temporaryAddress.startDate);
    if (isNaN(startDate.getTime())) {
      errors.push('temporaryAddress.startDate must be a valid date');
    }
  }

  // endDate is optional but should be valid if provided
  if (temporaryAddress.endDate) {
    const endDate = new Date(temporaryAddress.endDate);
    if (isNaN(endDate.getTime())) {
      errors.push('temporaryAddress.endDate must be a valid date');
    }
    
    // endDate should be after startDate
    if (temporaryAddress.startDate) {
      const startDate = new Date(temporaryAddress.startDate);
      if (!isNaN(startDate.getTime()) && !isNaN(endDate.getTime()) && endDate <= startDate) {
        errors.push('temporaryAddress.endDate must be after startDate');
      }
    }
  }

  // notes is optional but should be string if provided
  if (temporaryAddress.notes !== undefined && typeof temporaryAddress.notes !== 'string') {
    errors.push('temporaryAddress.notes must be a string');
  }

  // isActive should be boolean if provided, defaults to true
  if (temporaryAddress.isActive !== undefined && typeof temporaryAddress.isActive !== 'boolean') {
    errors.push('temporaryAddress.isActive must be a boolean');
  }

  if (errors.length > 0) {
    return errors.join('; ');
  }

  return null;
}

const memberAccessRoles = ['deacon', 'staff', 'helper', 'admin'];
export default function registerMemberRoutes(app) {
  /**
   * @route GET /api/members
   * @description List all active (non-deceased) members.
   * @usedByPage site/members-page.js
   * @usedByScript None found.
   */
  app.get('/api/members', async (c) => {
    try {
      let members = await safeCollectionFind('members');
      members = members.filter(m => !m.tags?.includes('deceased'));
      return c.json({ members, count: members.length });
    } catch (error) {
      getLogger().error(error, 'Error fetching members:');
      return c.json({ error: 'Failed to fetch members', message: error.message }, 500);
    }
  });

  /**
   * @route GET /api/households/:householdId/members
   * @description List members for one household; non-privileged users are restricted to their own household.
    * @usedByPage site/household-page.js, site/record-contact-page.js
   * @usedByScript None found.
   */
  app.get('/api/households/:householdId/members', async (c) => {
    let householdId = c.req.param('householdId');
    if (!verifyRole(c, memberAccessRoles)) {
      const members = await safeCollectionFind('members', { _id: c.req.memberId }) || [];
      if(!members.map(m=>m.householdId).includes(householdId)) {
        return c.json({ error: 'Unauthorized access' }, 403);
      }
    }
    try {
      const members = await safeCollectionFind('members', { householdId });
      return c.json({ members, count: members.length });
    } catch (error) {
      getLogger().error(error, 'Error fetching members:');
      return c.json({ error: 'Failed to fetch members', message: error.message }, 500);
    }
  });

  /**
   * @route GET /api/members/:id
   * @description Fetch one member profile by id with role/self access checks.
   * @usedByPage site/contact-summary-page.js, site/edit-member-page.js, site/help-page.js, site/household-page.js
   * @usedByScript None found.
   */
  app.get('/api/members/:id', async (c) => {
    try {
      const memberId = c.req.param('id');
      const members = await safeCollectionFind('members', { _id: memberId });
      const member = members[0];
      if (!member) {
        return c.json({ error: 'Member not found', message: 'No member found with the given ID.' }, 404);
      }
      if (!verifyRole(c, memberAccessRoles)) {
        if(c.req.memberId !== member._id) {
          return c.json({ error: 'Unauthorized access' }, 403);
        }
      }
      return c.json({ member });
    } catch (error) {
      getLogger().error(error, 'Error fetching member:');
      return c.json({ error: 'Failed to fetch member', message: error.message }, 500);
    }
  });

  /**
   * @route POST /api/members
   * @description Create a member; creates a household first when householdId is omitted.
   * @usedByPage site/edit-member-page.js
   * @usedByScript None found.
   */
  app.post('/api/members', async (c) => {
    try {
      const body = await c.req.json();
      if (Object.prototype.hasOwnProperty.call(body, 'email')) {
        body.email = normalizeEmailAddress(body.email);
      }
      getLogger().info({ body, memberId: c.req.memberId, role: c.req.role }, 'POST /api/members request');
      let householdId = body.householdId;
      if (!householdId) {
        if (!verifyRole(c, memberAccessRoles)) {
          const members = await safeCollectionFind('members', { _id: c.req.memberId }) || [];
          if(!members.map(m=>m.householdId).includes(householdId)) {
            return c.json({ error: 'Unauthorized access' }, 403);
          }
        }
        if (!body.lastName) {
          return c.json({ error: 'Validation failed', message: 'Missing lastName for household creation.' }, 400);
        }
        const householdRes = await safeCollectionInsert('households', {
          lastName: body.lastName,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        householdId = householdRes.insertedId?.toString(); // Ensure householdId is correctly assigned
      }

      const requiredFields = ['firstName', 'lastName', 'relationship', 'gender'];
      for (const field of requiredFields) {
        if (!body[field]) {
          return c.json({ error: 'Validation failed', message: `Missing required field: ${field}` }, 400);
        }
      }

      const validRelationships = ['head', 'spouse', 'child', 'other'];
      if (!validRelationships.includes(body.relationship)) {
        return c.json({ error: 'Validation failed', message: `Invalid relationship. Must be one of: ${validRelationships.join(', ')}` }, 400);
      }

      const validGenders = ['male', 'female'];
      if (!validGenders.includes(body.gender)) {
        return c.json({ error: 'Validation failed', message: `Invalid gender. Must be one of: ${validGenders.join(', ')}` }, 400);
      }

      if (body.tags && Array.isArray(body.tags)) {
        const validTags = tags.map(t => t.name);
        for (const tag of body.tags) {
          if (!validTags.includes(tag)) {
            return c.json({ error: 'Validation failed', message: `Invalid tag "${tag}". Must be one of: ${validTags.join(', ')}` }, 400);
          }
        }
      }

      if (body.age && body.birthDate) {
        return c.json({ error: 'Validation failed', message: 'Cannot provide both age and birthDate. Please provide only one.' }, 400);
      }

      if (body.age && (body.age < 0 || body.age > 150)) {
        return c.json({ error: 'Validation failed', message: 'Age must be between 0 and 150' }, 400);
      }

      if (Object.prototype.hasOwnProperty.call(body, 'supportLinks')) {
        const supportLinksResult = normalizeSupportLinks(body.supportLinks);
        if (supportLinksResult.error) {
          return c.json({ error: 'Validation failed', message: supportLinksResult.error }, 400);
        }
        body.supportLinks = supportLinksResult.value;
      }

      // Validate temporaryAddress if provided
      if (body.temporaryAddress) {
        const tempAddressError = validateTemporaryAddress(body.temporaryAddress);
        if (tempAddressError) {
          return c.json({ error: 'Validation failed', message: tempAddressError }, 400);
        }
        // Verify the location exists
        const locations = await safeCollectionFind('common_locations', { _id: body.temporaryAddress.locationId });
        if (locations.length === 0) {
          return c.json({ error: 'Validation failed', message: 'Invalid locationId: location not found' }, 400);
        }
        // Set isActive to true by default for new temporary addresses
        if (body.temporaryAddress.isActive === undefined) {
          body.temporaryAddress.isActive = true;
        }
      }

      const debugE2e = process.env.NODE_ENV !== 'test' || process.env.E2E_DEBUG_OUTPUT === '1';
      if (debugE2e) console.error('Building memberData object');
      const memberData = {
        ...body,
        householdId,
        
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      if (debugE2e) console.error('memberData built, about to insert');
      // only other deacons can modify tags as they allow secure access to the site
      const role = c.req.role; // Assuming role is set in the request
      if(memberAccessRoles.includes(role)) {
        memberData.tags = body.tags || [];
      }

      if (debugE2e) console.error('Calling safeCollectionInsert...');
      const result = await safeCollectionInsert('members', memberData);
      if (debugE2e) console.error('Insert completed, result:', result);
      return c.json({ message: 'Member created successfully', id: result.insertedId, member: memberData });
    } catch (error) {
      if (process.env.NODE_ENV !== 'test' || process.env.E2E_DEBUG_OUTPUT === '1') {
        console.error('=== CAUGHT ERROR in member creation ===');
        console.error('Error message:', error.message);
        console.error('Error stack:', error.stack);
      }
      getLogger().error({ error: error.message, stack: error.stack }, 'Error creating member:');
      return c.json({ error: 'Failed to create member', message: error.message }, 500);
    }
  });

  /**
   * @route PUT /api/members/:id
   * @description Update an existing member with validation for role, tag, address, and date constraints.
   * @usedByPage site/edit-member-page.js
   * @usedByScript None found.
   */
  app.put('/api/members/:id', async (c) => {
    try {
      const memberId = c.req.param('id');
      const body = await c.req.json();
      if (Object.prototype.hasOwnProperty.call(body, 'email')) {
        body.email = normalizeEmailAddress(body.email);
      }

      const requiredFields = ['firstName', 'lastName', 'relationship', 'gender'];
      for (const field of requiredFields) {
        if (!body[field]) {
          return validationErrorResponse(c, `Missing required field: ${field}`);
        }
      }

      const validRelationships = ['head', 'spouse', 'child', 'other'];
      if (!validRelationships.includes(body.relationship)) {
        return validationErrorResponse(c, `Invalid relationship. Must be one of: ${validRelationships.join(', ')}`);
      }

      const validGenders = ['male', 'female'];
      if (!validGenders.includes(body.gender)) {
        return validationErrorResponse(c, `Invalid gender. Must be one of: ${validGenders.join(', ')}`);
      }

      if (body.tags && Array.isArray(body.tags)) {
        const validTags = tags.map(t => t.name);
        for (const tag of body.tags) {
          if (!validTags.includes(tag)) {
            return validationErrorResponse(c, `Invalid tag "${tag}". Must be one of: ${validTags.join(', ')}`);
          }
        }
      }

      if (body.age && body.birthDate) {
        return validationErrorResponse(c, 'Cannot provide both age and birthDate. Please provide only one.');
      }

      if (body.age && (body.age < 0 || body.age > 150)) {
        return validationErrorResponse(c, 'Age must be between 0 and 150');
      }

      if (Object.prototype.hasOwnProperty.call(body, 'supportLinks')) {
        const supportLinksResult = normalizeSupportLinks(body.supportLinks);
        if (supportLinksResult.error) {
          return validationErrorResponse(c, supportLinksResult.error);
        }
        body.supportLinks = supportLinksResult.value;
      }

      // Validate temporaryAddress if provided
      if (body.temporaryAddress) {
        const tempAddressError = validateTemporaryAddress(body.temporaryAddress);
        if (tempAddressError) {
          return validationErrorResponse(c, tempAddressError);
        }
        const isClearingTemporaryAddress = body.temporaryAddress.isActive === false && !body.temporaryAddress.locationId;
        // Verify the location exists
        if (!isClearingTemporaryAddress) {
          const locations = await safeCollectionFind('common_locations', { _id: body.temporaryAddress.locationId });
          if (locations.length === 0) {
            return validationErrorResponse(c, 'Invalid locationId: location not found');
          }
        }
      }

      const members = await safeCollectionFind('members', { _id: memberId });
      const existingMember = members.pop();

      if (!existingMember) {
        return validationErrorResponse(c, 'The requested member was not found', 404);
      }

      const updateData = {
        ...existingMember,
        ...body,
        updatedAt: new Date().toISOString(),
      };
      const isClearingTemporaryAddress = body.temporaryAddress && body.temporaryAddress.isActive === false && !body.temporaryAddress.locationId;
      if (isClearingTemporaryAddress) {
        updateData.temporaryAddress = null;
      }
      // only other deacons can modify tags as they allow secure access to the site
      const role = c.req.role; // Assuming role is set in the request
      const nextTags = memberAccessRoles.includes(role) && Array.isArray(body.tags)
        ? body.tags
        : existingMember.tags || [];
      updateData.tags = nextTags;
      updateData.sessionVersion = sessionVersionAfterTagChange(existingMember, nextTags);

      if (body.birthDate) {
        delete updateData.age;
      } else if (body.age) {
        delete updateData.birthDate;
      }

      const result = await safeCollectionUpdate(
        'members',
        { _id: memberId },
        { $set: updateData }
      );

      if (result.modifiedCount === 0 && result.matchedCount > 0) {
        // No actual change, but the member was found. This is not an error.
        // The client will redirect, so no need to send a different message.
      } else if (result.modifiedCount === 0) {
        return validationErrorResponse(c, 'No changes were made', 400);
      }

      if (updateData.sessionVersion !== existingMember.sessionVersion) {
        invalidateMemberAuthSessionCache(memberId);
        await bumpAuthRevocationMarker();
      }

      return c.json({ message: 'Member updated successfully', member: updateData });
    } catch (error) {
      return handleApiError(c, error);
    }
  });

  /**
   * @route PUT /api/members/:id/temporary-address
   * @description Set or replace a member temporary address.
   * @usedByPage None found.
   * @usedByScript None found.
   */
  app.put('/api/members/:id/temporary-address', async (c) => {
    try {
      const memberId = c.req.param('id');
      const body = await c.req.json();

      // Get existing member
      const members = await safeCollectionFind('members', { _id: memberId });
      const member = members[0];
      if (!member) {
        return c.json({ error: 'Member not found', message: 'No member found with the given ID.' }, 404);
      }

      // Validate temporaryAddress
      if (!body.temporaryAddress) {
        return c.json({ error: 'Validation failed', message: 'temporaryAddress is required' }, 400);
      }

      const tempAddressError = validateTemporaryAddress(body.temporaryAddress);
      if (tempAddressError) {
        return c.json({ error: 'Validation failed', message: tempAddressError }, 400);
      }

      // Verify the location exists
      const locations = await safeCollectionFind('common_locations', { _id: body.temporaryAddress.locationId });
      if (locations.length === 0) {
        return c.json({ error: 'Validation failed', message: 'Invalid locationId: location not found' }, 400);
      }

      // Archive previous temporary address if it exists and is active
      if (member.temporaryAddress && member.temporaryAddress.isActive) {
        member.temporaryAddress.isActive = false;
      }

      // Set new temporary address
      const newTemporaryAddress = {
        ...body.temporaryAddress,
        isActive: body.temporaryAddress.isActive !== false
      };

      const result = await safeCollectionUpdate(
        'members',
        { _id: memberId },
        { $set: { temporaryAddress: newTemporaryAddress, updatedAt: new Date().toISOString() } }
      );

      if (result.modifiedCount === 0) {
        return c.json({ error: 'Update failed', message: 'Could not update member temporary address' }, 400);
      }

      return c.json({ 
        message: 'Temporary address set successfully', 
        member: { ...member, temporaryAddress: newTemporaryAddress, updatedAt: new Date().toISOString() }
      });
    } catch (error) {
      getLogger().error(error, 'Error setting temporary address:');
      return c.json({ error: 'Failed to set temporary address', message: error.message }, 500);
    }
  });

  /**
   * @route DELETE /api/members/:id/temporary-address
   * @description Clear a member temporary address.
   * @usedByPage None found.
   * @usedByScript None found.
   */
  app.delete('/api/members/:id/temporary-address', async (c) => {
    try {
      const memberId = c.req.param('id');

      // Get existing member
      const members = await safeCollectionFind('members', { _id: memberId });
      const member = members[0];
      if (!member) {
        return c.json({ error: 'Member not found', message: 'No member found with the given ID.' }, 404);
      }

      if (!member.temporaryAddress) {
        return c.json({ error: 'No temporary address', message: 'This member has no temporary address.' }, 404);
      }

      // Remove temporary address
      const result = await safeCollectionUpdate(
        'members',
        { _id: memberId },
        { $set: { temporaryAddress: null, updatedAt: new Date().toISOString() } }
      );

      if (result.modifiedCount === 0) {
        return c.json({ error: 'Update failed', message: 'Could not remove member temporary address' }, 400);
      }

      return c.json({ 
        message: 'Temporary address removed successfully',
        member: { ...member, updatedAt: new Date().toISOString() }
      });
    } catch (error) {
      getLogger().error(error, 'Error removing temporary address:');
      return c.json({ error: 'Failed to remove temporary address', message: error.message }, 500);
    }
  });

  /**
   * @route GET /api/members/:id/temporary-address-history
   * @description Return current temporary address plus placeholder history array.
   * @usedByPage None found.
   * @usedByScript None found.
   */
  app.get('/api/members/:id/temporary-address-history', async (c) => {
    try {
      const memberId = c.req.param('id');

      // Get existing member
      const members = await safeCollectionFind('members', { _id: memberId });
      const member = members[0];
      if (!member) {
        return c.json({ error: 'Member not found', message: 'No member found with the given ID.' }, 404);
      }

      // Return current temporary address (can be extended to support full history in future)
      const temporaryAddress = member.temporaryAddress || null;
      
      return c.json({ 
        memberId,
        currentTemporaryAddress: temporaryAddress,
        history: temporaryAddress ? [temporaryAddress] : []
      });
    } catch (error) {
      getLogger().error(error, 'Error fetching temporary address history:');
      return c.json({ error: 'Failed to fetch temporary address history', message: error.message }, 500);
    }
  });

  /**
   * @route GET /api/temporary-locations/active
   * @description List members currently marked at active temporary locations with location details.
   * @usedByPage None found.
   * @usedByScript None found.
   */
  app.get('/api/temporary-locations/active', async (c) => {
    try {
      // Get all members with active temporary addresses
      const members = await safeCollectionFind('members', { 'temporaryAddress.isActive': true });
      
      if (!members || members.length === 0) {
        return c.json({ members: [], count: 0 });
      }

      // Enhance with location details
      const enhancedMembers = [];
      for (const member of members) {
        if (member.temporaryAddress) {
          const locations = await safeCollectionFind('common_locations', { _id: member.temporaryAddress.locationId });
          const location = locations[0];
          enhancedMembers.push({
            _id: member._id,
            firstName: member.firstName,
            lastName: member.lastName,
            householdId: member.householdId,
            temporaryAddress: member.temporaryAddress,
            location: location || null
          });
        }
      }

      return c.json({ 
        members: enhancedMembers,
        count: enhancedMembers.length
      });
    } catch (error) {
      getLogger().error(error, 'Error fetching members at temporary locations:');
      return c.json({ error: 'Failed to fetch members at temporary locations', message: error.message }, 500);
    }
  });

  /**
   * @route GET /api/tags
   * @description Return valid member tags for UI validation and selection.
   * @usedByPage site/edit-member-page.js
   * @usedByScript None found.
   */
  app.get('/api/tags', async (c) => {
    return c.json({ tags });
  })
};