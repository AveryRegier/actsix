import { apiFetch } from './fetch-utils.js';
import { createAssignmentPicker } from './assignment-picker-widget.js';
import { renderAssignedAisleMap, renderWorshipMap } from './worship-map.js';
import { isWorshipPosition } from './worship-coverage.js';

const params = new URLSearchParams(window.location.search);
const eventId = params.get('eventId');
const serviceDate = params.get('serviceDate');

const pageMessage = document.getElementById('pageMessage');
const assignmentHeader = document.getElementById('assignmentHeader');
const assignmentsTableWrap = document.getElementById('assignmentsTableWrap');
const eventActions = document.getElementById('eventActions');

const assignmentCandidatesByEvent = new Map();
const quickAddRoleByEvent = new Map();
const allowQuickAddByEvent = new Map();
const requiredGenderByEvent = new Map();
let activeModalContext = null;
let assignmentModalPicker = null;
let assignmentModalElements = null;

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('printAssignmentsBtn').addEventListener('click', () => window.print());
  document.getElementById('closePositionCoverage').addEventListener('click', () => {
    document.getElementById('positionCoverageDialog').close();
  });

  if (!eventId && !serviceDate) {
    showMessage('Missing eventId or serviceDate.', true);
    return;
  }

  if (serviceDate) {
    await loadAssignmentsForDate(serviceDate);
    return;
  }

  await loadAssignmentsForEvent(eventId);
});



function showMessage(message, isError) {
  pageMessage.style.display = 'block';
  pageMessage.className = `api-status ${isError ? 'disconnected' : 'connected'}`;
  pageMessage.textContent = message;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getStatusColors(status) {
  const color = status?.color || 'red';
  const backgroundByColor = {
    red: '#fde7e7',
    yellow: '#fff5d6',
    green: '#e2f5e7'
  };
  const textByColor = {
    red: '#9f1c1c',
    yellow: '#8a6500',
    green: '#136f2d'
  };

  return {
    background: backgroundByColor[color] || backgroundByColor.red,
    text: textByColor[color] || textByColor.red
  };
}

function renderFilledBadge(status) {
  const colors = getStatusColors(status);
  const filledCount = status?.filledCount || 0;
  const totalPositions = status?.totalPositions || 0;
  return `<span class="status-badge" style="background:${colors.background}; color:${colors.text};">Filled: ${filledCount}/${totalPositions}</span>`;
}

function renderUnavailableMembersCallout(unavailableMembers) {
  const memberNames = (Array.isArray(unavailableMembers) ? unavailableMembers : [])
    .map(getMemberDisplayName)
    .map(escapeHtml);

  return memberNames.length
    ? `<div class="unavailable-members-callout" style="background:#fff5d6; border:1px solid #e3c976; border-radius:8px; padding:12px; margin-top:10px;"><strong>Unavailable members:</strong> ${memberNames.join(', ')}</div>`
    : '<div class="unavailable-members-callout" style="background:#e2f5e7; border:1px solid #98c5a2; border-radius:8px; padding:12px; margin-top:10px;"><strong>No members have marked themselves unavailable.</strong></div>';
}

function getMemberDisplayName(member) {
  if (!member) {
    return 'Open';
  }

  const first = String(member.firstName || '').trim();
  const last = String(member.lastName || '').trim();
  const full = `${first} ${last}`.trim();
  return full || 'Open';
}

function ensureAssignmentModal() {
  if (assignmentModalElements) {
    return assignmentModalElements;
  }

  const overlay = document.createElement('div');
  overlay.id = 'assignmentEditModal';
  overlay.tabIndex = -1;
  overlay.style.position = 'fixed';
  overlay.style.inset = '0';
  overlay.style.background = 'rgba(0, 0, 0, 0.35)';
  overlay.style.display = 'none';
  overlay.style.alignItems = 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.zIndex = '1200';

  const panel = document.createElement('div');
  panel.style.width = 'min(620px, 92vw)';
  panel.style.maxHeight = '86vh';
  panel.style.overflow = 'auto';
  panel.style.background = '#fff';
  panel.style.borderRadius = '12px';
  panel.style.padding = '16px';
  panel.style.boxShadow = '0 16px 40px rgba(0,0,0,0.22)';

  const title = document.createElement('div');
  title.style.fontSize = '1.05em';
  title.style.fontWeight = '600';
  title.style.marginBottom = '8px';

  const subtitle = document.createElement('div');
  subtitle.style.color = '#426671';
  subtitle.style.fontSize = '0.92em';
  subtitle.style.marginBottom = '12px';

  const pickerContainer = document.createElement('div');
  pickerContainer.style.marginBottom = '14px';

  const actions = document.createElement('div');
  actions.style.display = 'flex';
  actions.style.gap = '8px';
  actions.style.justifyContent = 'flex-end';
  actions.style.flexWrap = 'wrap';

  const clearButton = document.createElement('button');
  clearButton.type = 'button';
  clearButton.className = 'btn';
  clearButton.textContent = 'Clear Assignment';

  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.className = 'btn';
  cancelButton.textContent = 'Cancel';

  const saveButton = document.createElement('button');
  saveButton.type = 'button';
  saveButton.className = 'btn';
  saveButton.textContent = 'Save';

  actions.appendChild(clearButton);
  actions.appendChild(cancelButton);
  actions.appendChild(saveButton);

  panel.appendChild(title);
  panel.appendChild(subtitle);
  panel.appendChild(pickerContainer);
  panel.appendChild(actions);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      closeAssignmentModal();
    }
  });

  cancelButton.addEventListener('click', () => closeAssignmentModal());

  clearButton.addEventListener('click', async () => {
    if (!activeModalContext) {
      return;
    }
    await saveSinglePositionAssignment(activeModalContext.eventId, activeModalContext.positionId, null);
  });

  async function triggerModalSave() {
    if (!activeModalContext) {
      return;
    }
    const selectedMemberId = assignmentModalPicker?.getValue() || null;
    await saveSinglePositionAssignment(activeModalContext.eventId, activeModalContext.positionId, selectedMemberId);
  }

  saveButton.addEventListener('click', triggerModalSave);

  overlay.addEventListener('keydown', async (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) {
      return;
    }

    event.preventDefault();
    await triggerModalSave();
  });

  assignmentModalElements = {
    overlay,
    title,
    subtitle,
    pickerContainer
  };

  return assignmentModalElements;
}

function closeAssignmentModal() {
  if (!assignmentModalElements) {
    return;
  }

  assignmentModalElements.overlay.style.display = 'none';
  assignmentModalElements.pickerContainer.innerHTML = '';
  assignmentModalPicker = null;
  activeModalContext = null;
}

function openAssignmentModal(context) {
  const modal = ensureAssignmentModal();
  activeModalContext = context;
  modal.title.textContent = `Assign ${context.positionLabel}`;
  modal.subtitle.textContent = `${context.eventTime} - ${context.eventTitle}`;
  modal.overlay.style.display = 'flex';
  modal.overlay.focus();

  // Load candidates on-demand if not already cached
  loadAssignmentModalData(context);
}

async function loadAssignmentModalData(context) {
  const modal = ensureAssignmentModal();
  
  // Check if we already have candidates cached
  let candidates = assignmentCandidatesByEvent.get(context.eventId);
  let quickAddRole = quickAddRoleByEvent.get(context.eventId) || '';
  let allowQuickAdd = allowQuickAddByEvent.get(context.eventId) === true;
  let requiredGender = requiredGenderByEvent.get(context.eventId) || '';
  
  // If not cached, load from per-event endpoint
  if (!candidates) {
    try {
      const body = await apiFetch(`/api/events/${encodeURIComponent(context.eventId)}/assignments`);
      if (body) {
        candidates = Array.isArray(body.assignmentCandidates) ? body.assignmentCandidates : [];
        quickAddRole = String(body.quickAddAssigneeRole || '').trim();
        allowQuickAdd = body.allowQuickAddAssignee === true;
        requiredGender = String(body.requiredGender || '').trim().toLowerCase();
        
        // Cache for future use
        assignmentCandidatesByEvent.set(context.eventId, candidates);
        quickAddRoleByEvent.set(context.eventId, quickAddRole);
        allowQuickAddByEvent.set(context.eventId, allowQuickAdd);
        requiredGenderByEvent.set(context.eventId, requiredGender);
      }
    } catch (error) {
      showMessage('Failed to load assignment options.', true);
      closeAssignmentModal();
      return;
    }
  }
  
  candidates = candidates || [];
  
  assignmentModalPicker = createAssignmentPicker({
    container: modal.pickerContainer,
    options: candidates,
    selectedValues: context.assignedMemberId ? [context.assignedMemberId] : [],
    multi: false,
    searchPlaceholder: 'Type to filter names...',
    allowQuickAdd: allowQuickAdd && Boolean(quickAddRole),
    quickAddLabel: 'Add new member',
    quickAddRoleLabel: quickAddRole,
    quickAddRequiredGender: requiredGender,
    onQuickAdd: async ({ fullName, gender }) => {
      let body = null;
      try {
        body = await apiFetch(`/api/events/${encodeURIComponent(context.eventId)}/assignment-candidates`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName,
            role: quickAddRole,
            gender
          })
        });
      } catch (error) {
        showMessage(error?.cause?.message || error.message || 'Failed to add member.', true);
        return null;
      }

      if (!body?.candidate?._id) {
        showMessage('Failed to add member.', true);
        return null;
      }

      const currentCandidates = assignmentCandidatesByEvent.get(context.eventId) || [];
      const nextCandidates = [...currentCandidates.filter(candidate => candidate._id !== body.candidate._id), body.candidate];
      assignmentCandidatesByEvent.set(context.eventId, nextCandidates);
      showMessage(`Added ${body.candidate.firstName} ${body.candidate.lastName} as ${quickAddRole}.`, false);
      return body.candidate;
    }
  });
}

function formatDateHeading(dateValue) {
  if (!dateValue) {
    return 'Unknown Date';
  }

  const parsed = new Date(`${dateValue}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return dateValue;
  }

  return parsed.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  });
}

const ASSIGNMENTS_TABLE_HEAD = `
        <tr>
          <th class="desktop-only">Priority</th>
          <th class="desktop-only">Position ID</th>
          <th>Label</th>
          <th class="desktop-only">Note</th>
          <th>Assigned To</th>
        </tr>`;

function renderPositionLeadCells(position, event) {
  const note = position.note ? escapeHtml(position.note) : '';
  const label = isWorshipPosition(position.positionId)
    ? `<button type="button" class="position-coverage-trigger" data-event-id="${escapeHtml(event._id)}" data-position-id="${escapeHtml(position.positionId)}" aria-haspopup="dialog">${escapeHtml(position.label)}</button>`
    : escapeHtml(position.label);
  return `
            <td class="desktop-only">${escapeHtml(position.priority)}</td>
            <td class="desktop-only">${escapeHtml(position.positionId)}</td>
            <td>${label}${note ? `<div class="mobile-only position-note">${note}</div>` : ''}</td>
            <td class="desktop-only">${note || '<span style="color:#6d7c82;">-</span>'}</td>`;
}

function renderAssignmentsTable(event, canManage) {
  return `
    <table class="summary-table">
      <thead>${ASSIGNMENTS_TABLE_HEAD}
      </thead>
      <tbody>
        ${event.positions.map(position => `
          <tr>${renderPositionLeadCells(position, event)}
            <td>
              ${canManage
                ? `<button
                    type="button"
                    class="assignment-edit-trigger"
                    data-event-id="${escapeHtml(event._id)}"
                    data-event-title="${escapeHtml(event.title || '')}"
                    data-event-time="${escapeHtml(event.serviceTime || '')}"
                    data-position-id="${escapeHtml(position.positionId)}"
                    data-position-label="${escapeHtml(position.label)}"
                    data-assigned-member-id="${escapeHtml(position.assignedMember?._id || '')}"
                    style="background:none; border:none; padding:0; margin:0; text-decoration:underline; color:${position.assignedMember ? '#1f4f5a' : '#b30000'}; cursor:pointer; font:inherit;"
                  >${escapeHtml(getMemberDisplayName(position.assignedMember))}</button>`
                : (position.assignedMember
                    ? `${escapeHtml(position.assignedMember.firstName)} ${escapeHtml(position.assignedMember.lastName)}`
                    : '<span style="color:#b30000;">Open</span>')}
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderAssignmentsTableWithPositions(event, positions, canManage) {
  // Variant that accepts positions as a parameter instead of reading from event.positions
  return `
    <table class="summary-table">
      <thead>${ASSIGNMENTS_TABLE_HEAD}
      </thead>
      <tbody>
        ${(positions || []).map(position => `
          <tr>${renderPositionLeadCells(position, event)}
            <td>
              ${canManage
                ? `<button
                    type="button"
                    class="assignment-edit-trigger"
                    data-event-id="${escapeHtml(event._id)}"
                    data-event-title="${escapeHtml(event.title || '')}"
                    data-event-time="${escapeHtml(event.serviceTime || '')}"
                    data-position-id="${escapeHtml(position.positionId)}"
                    data-position-label="${escapeHtml(position.label)}"
                    data-assigned-member-id="${escapeHtml(position.assignedMember?._id || '')}"
                    style="background:none; border:none; padding:0; margin:0; text-decoration:underline; color:${position.assignedMember ? '#1f4f5a' : '#b30000'}; cursor:pointer; font:inherit;"
                  >${escapeHtml(getMemberDisplayName(position.assignedMember))}</button>`
                : (position.assignedMember
                    ? `${escapeHtml(position.assignedMember.firstName)} ${escapeHtml(position.assignedMember.lastName)}`
                    : '<span style="color:#b30000;">Open</span>')}
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderCoverageHint(positions) {
  return positions.some(position => isWorshipPosition(position.positionId))
    ? '<div class="position-coverage-hint" style="margin-top:12px; color:#426671;">Click a position label to see its serving sections.</div>'
    : '';
}

function renderAssignmentBlock(event, unavailableMembers, canManage, assignmentCandidates) {
  const assignmentHint = canManage
    ? '<div style="margin-top:12px; background:#eef5f7; border:1px solid #c9d8de; border-radius:8px; padding:10px; color:#426671;">Click Open or an assigned name to edit assignment.</div>'
    : '';

  return `
    <section style="border:1px solid #d7dce3; border-radius:10px; padding:14px; background:#fff; margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; gap:12px; align-items:flex-start; flex-wrap:wrap;">
        <div>
          <div style="font-weight:600; font-size:1.1em;">${escapeHtml(event.serviceTime || '')} - ${escapeHtml(event.title || '')}</div>
        </div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
        ${renderFilledBadge(event.status)}
      </div>
      ${renderUnavailableMembersCallout(unavailableMembers)}
      <div style="margin-top:14px;">
        ${renderAssignmentsTable(event, canManage)}
      </div>
      ${renderCoverageHint(event.positions)}
      ${renderWorshipMap(event.positions)}
      ${assignmentHint}
    </section>
  `;
}

function renderAssignmentBlockWithPositions(event, positions, unavailableMembers, canManage) {
  // Variant for when positions come from the API response, not embedded in event
  const assignmentHint = canManage
    ? '<div style="margin-top:12px; background:#eef5f7; border:1px solid #c9d8de; border-radius:8px; padding:10px; color:#426671;">Click Open or an assigned name to edit assignment.</div>'
    : '';

  return `
    <section style="border:1px solid #d7dce3; border-radius:10px; padding:14px; background:#fff; margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; gap:12px; align-items:flex-start; flex-wrap:wrap;">
        <div>
          <div style="font-weight:600; font-size:1.1em;">${escapeHtml(event.serviceTime || '')} - ${escapeHtml(event.title || '')}</div>
        </div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
        ${renderFilledBadge(event.status)}
      </div>
      ${renderUnavailableMembersCallout(unavailableMembers)}
      <div style="margin-top:14px;">
        ${renderAssignmentsTableWithPositions(event, positions, canManage)}
      </div>
      ${renderCoverageHint(positions)}
      ${renderWorshipMap(positions)}
      ${assignmentHint}
    </section>
  `;
}

// items: [{ event, cancelGroup: { key, title } }]; one button per group, cancelling all of the group's events.
function renderCancelEventButtons(items) {
  const groups = new Map();
  items
    .filter(item => item.event && item.event.isCancelled !== true)
    .forEach(item => {
      const key = item.cancelGroup?.key || item.event.eventType || item.event._id;
      if (!groups.has(key)) {
        groups.set(key, { title: item.cancelGroup?.title || item.event.title || 'Event', events: [] });
      }
      groups.get(key).events.push(item.event);
    });

  return Array.from(groups.values()).map(group => {
    const serviceDate = group.events[0].serviceDate || '';
    const label = `${group.title}${serviceDate ? ` on ${serviceDate}` : ''} (${group.events.length} ${group.events.length === 1 ? 'activity' : 'activities'}, including setup and cleanup)`;

    return `<button
    type="button"
    class="btn cancel-event-button"
    data-event-ids="${escapeHtml(group.events.map(event => event._id).join(','))}"
    data-cancel-label="${escapeHtml(label)}"
    data-service-date="${escapeHtml(serviceDate)}"
    style="background:#9f1c1c; margin-right:8px;"
  >Cancel ${escapeHtml(group.title)}</button>`;
  }).join('');
}
function wireCancelEventButtons() {
  Array.from(eventActions.querySelectorAll('.cancel-event-button')).forEach(button => {
    button.addEventListener('click', async () => {
      const calendarEventIds = (button.getAttribute('data-event-ids') || '').split(',').filter(Boolean);
      const label = button.getAttribute('data-cancel-label') || 'this event';
      const serviceDate = button.getAttribute('data-service-date') || '';

      if (!window.confirm(`Cancel ${label}? It will no longer appear in upcoming sign-ups.`)) {
        return;
      }

      button.disabled = true;
      try {
        for (const calendarEventId of calendarEventIds) {
          await apiFetch(`/api/events/${encodeURIComponent(calendarEventId)}/cancel`, {
            method: 'PUT'
          });
        }
        showMessage('Event cancelled.', false);
        if (eventId) {
          await loadAssignmentsForEvent(eventId);
        } else {
          await loadAssignmentsForDate(serviceDate);
        }
      } catch (error) {
        button.disabled = false;
        showMessage(error?.cause?.message || error.message || 'Failed to cancel event.', true);
      }
    });
  });
}
async function saveSinglePositionAssignment(eventId, positionId, memberId) {
  try {
    await apiFetch(`/api/events/${encodeURIComponent(eventId)}/assignments`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        assignments: [
          {
            positionId,
            memberId
          }
        ]
      })
    });
  } catch (error) {
    showMessage(error?.cause?.message || error.message || 'Failed to save assignments.', true);
    return;
  }

  showMessage('Assignments updated.', false);
  closeAssignmentModal();

  if (serviceDate) {
    await loadAssignmentsForDate(serviceDate);
    return;
  }

  await loadAssignmentsForEvent(eventId);
}

function wireAssignmentEditTriggers() {
  Array.from(document.querySelectorAll('.assignment-edit-trigger')).forEach(button => {
    button.addEventListener('click', async () => {
      openAssignmentModal({
        eventId: button.getAttribute('data-event-id'),
        eventTitle: button.getAttribute('data-event-title') || '',
        eventTime: button.getAttribute('data-event-time') || '',
        positionId: button.getAttribute('data-position-id'),
        positionLabel: button.getAttribute('data-position-label') || '',
        assignedMemberId: button.getAttribute('data-assigned-member-id') || null
      });
    });
  });
}

function wirePositionCoverageTriggers(items) {
  const positionsByEvent = new Map(items.map(item => [String(item.event._id), item.positions]));
  const dialog = document.getElementById('positionCoverageDialog');
  for (const button of assignmentsTableWrap.querySelectorAll('.position-coverage-trigger')) {
    button.addEventListener('click', () => {
      const positions = positionsByEvent.get(button.dataset.eventId);
      const position = positions.find(item => String(item.positionId) === button.dataset.positionId);
      const assignedPositionIds = positions
        .filter(item => item.assignedMemberId || item.assignedMember?._id)
        .map(item => item.positionId);
      const assigned = Boolean(position.assignedMemberId || position.assignedMember?._id);
      document.getElementById('positionCoverageTitle').textContent = position.label;
      document.getElementById('positionCoverageDescription').textContent = assigned
        ? 'Sections currently served by this position.'
        : 'If filled, this position would serve these sections.';
      document.getElementById('positionCoverageMap').innerHTML = renderAssignedAisleMap(
        position.positionId,
        position.note || '',
        assignedPositionIds,
        {
          legend: 'Serving sections',
          ariaLabel: `Serving sections for ${position.label}`
        }
      );
      dialog.showModal();
    });
  }
}

// Finds every manageable event on the same date in the same activity group so one button cancels them all.
async function loadCancelGroupItems(event, cancelGroup) {
  const self = { event, cancelGroup };
  if (!cancelGroup || !event.serviceDate) {
    return [self];
  }

  try {
    const sameDate = await apiFetch(`/api/event-assignments?serviceDate=${encodeURIComponent(event.serviceDate)}`);
    const related = (Array.isArray(sameDate) ? sameDate : [])
      .filter(item => item.event && item.canManageAssignments === true && item.cancelGroup?.key === cancelGroup.key);
    return related.length > 0 ? related : [self];
  } catch {
    return [self];
  }
}

async function loadAssignmentsForEvent(calendarEventId) {
  let body = null;
  try {
    body = await apiFetch(`/api/events/${encodeURIComponent(calendarEventId)}/assignments`);
  } catch (error) {
    showMessage(error?.cause?.message || error.message || 'Failed to load assignments.', true);
    return;
  }

  const event = body.event;
  const canManage = body.canManageAssignments === true;
  const assignmentCandidates = Array.isArray(body.assignmentCandidates) ? body.assignmentCandidates : [];
  const quickAddAssigneeRole = String(body.quickAddAssigneeRole || '').trim();
  const allowQuickAddAssignee = body.allowQuickAddAssignee === true;
  const requiredGender = String(body.requiredGender || '').trim().toLowerCase();
  assignmentCandidatesByEvent.set(event._id, assignmentCandidates);
  quickAddRoleByEvent.set(event._id, quickAddAssigneeRole);
  allowQuickAddByEvent.set(event._id, allowQuickAddAssignee);
  requiredGenderByEvent.set(event._id, requiredGender);

  assignmentHeader.innerHTML = `
    <div style="display:flex; justify-content:space-between; gap:12px; align-items:flex-start; flex-wrap:wrap;">
      <div>
        <div style="font-weight:600; font-size:1.15em;">${escapeHtml(event.title || '')}</div>
        <div style="color:#666; margin-top:4px;">${escapeHtml(event.serviceDate || '')} at ${escapeHtml(event.serviceTime || '')}</div>
        ${event.isCancelled === true ? '<span class="status-badge" style="background:#9f1c1c; color:#fff;">Cancelled</span>' : ''}
      </div>
    </div>
  `;

  assignmentsTableWrap.innerHTML = renderAssignmentBlock(event, body.unavailableMembers, canManage, assignmentCandidates);
  wirePositionCoverageTriggers([{ event, positions: event.positions }]);
  eventActions.innerHTML = canManage ? renderCancelEventButtons(await loadCancelGroupItems(event, body.cancelGroup)) : '';
  wireCancelEventButtons();
  if (canManage) {
    wireAssignmentEditTriggers();
  }
}

async function loadAssignmentsForDate(date) {
  // Use new bulk endpoint that returns all events for a date efficiently
  const allAssignments = await apiFetch(`/api/event-assignments?serviceDate=${encodeURIComponent(date)}`);
  
  const events = Array.isArray(allAssignments) ? allAssignments : [];
  if (events.length === 0) {
    assignmentsTableWrap.innerHTML = '';
    eventActions.innerHTML = '';
    showMessage('No active events for this date. Cancelled events are not shown.', true);
    return;
  }

  assignmentHeader.innerHTML = `
    <div style="display:flex; justify-content:space-between; gap:12px; align-items:flex-start; flex-wrap:wrap;">
      <div>
        <div style="font-weight:600; font-size:1.15em;">Assignments for ${escapeHtml(formatDateHeading(date))}</div>
      </div>
      <div><span class="status-badge">${events.length} events</span></div>
    </div>
  `;
  const validEvents = events.filter(item => item.event && Array.isArray(item.openPositions));
  if (validEvents.length === 0) {
    showMessage('No printable assignments available for this date.', true);
    return;
  }

  validEvents.sort((a, b) => String(a.event.serviceTime || '').localeCompare(String(b.event.serviceTime || '')));
  
  // Render all events with their assignments
  assignmentsTableWrap.innerHTML = validEvents
    .map(item => renderAssignmentBlockWithPositions(
      item.event,
      item.positions || [],
      item.unavailableMembers,
      item.canManageAssignments === true
    ))
    .join('');
  wirePositionCoverageTriggers(validEvents.map(item => ({ event: item.event, positions: item.positions || [] })));

  eventActions.innerHTML = renderCancelEventButtons(
    validEvents.filter(item => item.canManageAssignments === true)
  );
  wireCancelEventButtons();

  if (validEvents.some(item => item.canManageAssignments === true)) {
    wireAssignmentEditTriggers();
  }
}




