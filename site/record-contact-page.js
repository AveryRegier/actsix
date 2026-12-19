// Polyfill Array.from for older browsers (must load first)
if (!Array.from) {
    Array.from = function(arrayLike) {
        return Array.prototype.slice.call(arrayLike);
    };
}

import { formatAddressForDisplay, formatAddressForMaps } from './address-utils.js';

// Load reusable navigation bar and initialize page
document.addEventListener('DOMContentLoaded', async function() {
    // get household id from request parameter
    const urlParams = new URLSearchParams(window.location.search);
    const currentHouseholdId = urlParams.get('householdId');
    const contactId = urlParams.get('contactId');
    const isEditMode = Boolean(contactId);
    const currentMemberId = (() => { try { return localStorage.getItem('memberId'); } catch (e) { return null; } })();
    const requestedDeaconMemberId = urlParams.get('deaconMemberId');
    const preferredAssignedMemberId = requestedDeaconMemberId || currentMemberId;
    const returnToInput = document.getElementById('returnTo');
    const pageTitle = document.getElementById('contact-page-title');
    const contactForm = document.getElementById('contact-form');
    const submitContactBtn = document.getElementById('submitContactBtn');

    function syncNoteSelectionMode() {
        const contactTypeSelect = document.getElementById('contact-type');
        const isNote = contactTypeSelect && contactTypeSelect.value.toLowerCase() === 'note';
        Array.from(document.querySelectorAll('#deaconsSection input[name="deaconId"]')).forEach((checkbox) => {
            checkbox.disabled = Boolean(isNote);
            if (isNote) {
                checkbox.checked = false;
            }
        });
        const noteRecorderHint = document.getElementById('note-recorder-hint');
        if (noteRecorderHint) {
            noteRecorderHint.style.display = isNote ? 'block' : 'none';
        }
    }

    if (isEditMode) {
        if (pageTitle) {
            pageTitle.innerHTML = '<span style="font-size:1.1em;">✏️</span>Edit Contact';
        }
        if (submitContactBtn) {
            submitContactBtn.textContent = 'Save Changes';
        }
        if (contactForm) {
            contactForm.action = '/form/edit-contact';
        }
        document.title = 'Edit Contact - Deacon Care System';
    }

    function formatDateForInput(value) {
        if (!value) {
            return '';
        }
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) {
            return '';
        }
        const yyyy = parsed.getFullYear();
        const mm = String(parsed.getMonth() + 1).padStart(2, '0');
        const dd = String(parsed.getDate()).padStart(2, '0');
        return yyyy + '-' + mm + '-' + dd;
    }

    function applyContactToForm(contact) {
        if (!contact) {
            return;
        }
        const contactDateInput = document.getElementById('contact-date');
        const summaryInput = document.getElementById('summary');
        const contactTypeSelect = document.getElementById('contact-type');
        const followUpInput = document.getElementById('follow-up-required');

        if (contactDateInput) {
            contactDateInput.value = formatDateForInput(contact.contactDate);
        }
        if (summaryInput) {
            summaryInput.value = contact.summary || '';
        }
        if (contactTypeSelect && contact.contactType) {
            contactTypeSelect.value = String(contact.contactType).toLowerCase();
        }
        if (followUpInput) {
            followUpInput.checked = Boolean(contact.followUpRequired);
        }

        const selectedMemberIds = new Set(Array.isArray(contact.memberId) ? contact.memberId : [contact.memberId]);
        const selectedDeaconIds = new Set(Array.isArray(contact.deaconId) ? contact.deaconId : [contact.deaconId]);

        Array.from(document.querySelectorAll('#membersSection input[name="memberId"]')).forEach((checkbox) => {
            checkbox.checked = selectedMemberIds.has(checkbox.value);
        });

        Array.from(document.querySelectorAll('#deaconsSection input[name="deaconId"]')).forEach((checkbox) => {
            checkbox.checked = selectedDeaconIds.has(checkbox.value);
        });
        syncNoteSelectionMode();
    }

    // Preserve where user came from so server can redirect back after submit.
    // Prefer explicit returnTo param, else use same-origin referrer that is not this page.
    if (returnToInput) {
        const explicitReturnTo = urlParams.get('returnTo');
        let resolvedReturnTo = '';
        if (explicitReturnTo) {
            resolvedReturnTo = explicitReturnTo;
        } else if (document.referrer) {
            try {
                const refUrl = new URL(document.referrer);
                if (refUrl.origin === window.location.origin && !refUrl.pathname.endsWith('/record-contact.html')) {
                    resolvedReturnTo = refUrl.pathname + refUrl.search + refUrl.hash;
                }
            } catch (e) {
                resolvedReturnTo = '';
            }
        }
        returnToInput.value = resolvedReturnTo;
    }

    // Set hidden field value
    const householdIdInput = document.getElementById('householdId');
    if (householdIdInput && currentHouseholdId) {
        householdIdInput.value = currentHouseholdId;
    }
    const contactIdInput = document.getElementById('contactId');
    if (contactIdInput && contactId) {
        contactIdInput.value = contactId;
    }

    // Dynamically preset contact date to today
    const contactDateInput = document.getElementById('contact-date');
    if (contactDateInput && !isEditMode) {
        const today = new Date();
        const yyyy = today.getFullYear();
        const mm = String(today.getMonth() + 1).padStart(2, '0');
        const dd = String(today.getDate()).padStart(2, '0');
        contactDateInput.value = yyyy + '-' + mm + '-' + dd;
    }
    // Use the new API to fetch members
    try {
        const membersResponse = await fetch('api/households/' + currentHouseholdId + '/members');
        console.log('Members Response Status:', membersResponse.status);
        const membersData = await membersResponse.json();
        console.log('Members Response:', membersData);
        const members = membersData.members;

        // Populate members section
        const membersSection = document.getElementById('membersSection');
        var memberItems = [];
        for (var i = 0; i < members.length; i++) {
            var member = members[i];
            if (member.tags && member.tags.includes('deceased')) continue;

            var isSelected = member.tags && member.tags.some(function(tag) {
                return ['cancer', 'shut-in', 'long-term-needs'].includes(tag);
            });
            var displayName = member.relationship === 'head'
                ? member.firstName + ' ' + member.lastName
                : member.firstName + ' ' + member.lastName + ' (' + member.relationship + ')';

            memberItems.push(
                '<div class="member-item">' +
                '<input type="checkbox" id="member-' + member._id + '" name="memberId" value="' + member._id + '" ' + (isSelected ? 'checked' : '') + '>' +
                '<label for="member-' + member._id + '">' + displayName + '</label>' +
                '&nbsp;<p>' + member.phone + '</p>' +
                '</div>'
            );
        }
        membersSection.innerHTML = memberItems.join('');

        // Fetch assigned deacons
        const assignmentsResponse = await fetch('api/households/' + currentHouseholdId + '/assignments');
        const assignmentsData = await assignmentsResponse.json();
        const assignedDeacons = assignmentsData.assignments;

        // Populate assigned deacons section
        const deaconsSection = document.getElementById('deaconsSection');
        var deaconItems = [];
        for (var j = 0; j < assignedDeacons.length; j++) {
            var assignment = assignedDeacons[j];
            var shouldPrecheck = preferredAssignedMemberId && assignment.deacon && assignment.deacon._id === preferredAssignedMemberId;
            deaconItems.push(
                '<div class="member-item">' +
                '<input type="checkbox" id="deacon-' + assignment.deacon._id + '" name="deaconId" value="' + assignment.deacon._id + '" ' + (shouldPrecheck ? 'checked' : '') + '>' +
                '<label for="deacon-' + assignment.deacon._id + '">' + assignment.deacon.firstName + ' ' + assignment.deacon.lastName + '</label>' +
                '</div>'
            );
        }
        deaconsSection.innerHTML = deaconItems.join('');
        syncNoteSelectionMode();
        document.getElementById('contact-type').addEventListener('change', syncNoteSelectionMode);

        // Fetch household details
        const householdResponse = await fetch('api/households/' + currentHouseholdId);
        const household = await householdResponse.json();

        // Display household phone numbers and address
        const contactTypeSection = document.getElementById('contact-type').parentElement;
        const householdInfo = document.createElement('div');
        var infoHtml = '';
        if (household.primaryPhone) {
            infoHtml += '<div class="form-group"><label>Household Phone</label><p>' + household.primaryPhone + '</p></div>';
        }
        if (household.address) {
            const displayAddress = formatAddressForDisplay(household.address).replace(/<br>/g, ', ');
            const mapsUrl = formatAddressForMaps(household.address);
            infoHtml += '<div class="form-group"><label>Address</label><p><a href="' + mapsUrl + '" target="_blank" rel="noopener noreferrer" style="color: #0066cc; text-decoration: none;">' + displayAddress + '</a></p></div>';
        }

        // Add temporary location info placeholder if available
        let tempMember = null;
        for (var tm = 0; tm < members.length; tm++) {
            var m = members[tm];
            if (m.temporaryAddress && m.temporaryAddress.isActive && m.temporaryAddress.locationId) {
                tempMember = m;
                break;
            }
        }
        if (tempMember) {
            infoHtml += '<div class="temp-location-info-container"></div>';
        }

        householdInfo.innerHTML = infoHtml;
        contactTypeSection.insertAdjacentElement('afterend', householdInfo);

        // Fetch and display temporary location if available
        if (tempMember) {
            const { apiFetch } = await import('./fetch-utils.js');
            apiFetch('api/common-locations/' + tempMember.temporaryAddress.locationId)
                .then(data => {
                    // apiFetch already returns parsed JSON
                    const location = data.location;
                    if (location && location.address) {
                        const mapsUrl = formatAddressForMaps(location.address);
                        const displayAddress = formatAddressForDisplay(location.address, false);
                        const roomInfo = tempMember.temporaryAddress.roomNumber ? ' • Room/Unit: ' + tempMember.temporaryAddress.roomNumber : '';
                        const container = document.querySelector('.temp-location-info-container');
                        if (container) {
                            let html = '<div class="form-group"><div style="background-color: #fff3cd; border: 1px solid #ffc107; border-radius: 4px; padding: 10px;">' +
                                '<strong style="color: #856404;">Current Location:</strong>' +
                                '<div style="margin-top: 5px;">' +
                                '<span style="color: #333;">' + location.name + roomInfo + '</span>' +
                                '</div>' +
                                '<div style="margin-top: 3px; font-size: 0.9em;">' +
                                '<a href="' + mapsUrl + '" target="_blank" rel="noopener noreferrer" style="color: #0066cc; text-decoration: none;">' + displayAddress + '</a>' +
                                '</div>';
                            if (tempMember.temporaryAddress.startDate) {
                                html += '<div style="margin-top: 3px; font-size: 0.85em; color: #666;">Since: ' + new Date(tempMember.temporaryAddress.startDate).toLocaleDateString() + '</div>';
                            }
                            if (tempMember.temporaryAddress.notes) {
                                html += '<div style="margin-top: 5px; font-size: 0.9em; font-style: italic; color: #555;">' + tempMember.temporaryAddress.notes + '</div>';
                            }
                            html += '</div></div>';
                            container.innerHTML = html;
                        }
                    }
                })
                .catch(err => console.error('Error fetching location:', err));
        }

        if (isEditMode && contactId) {
            const contactResponse = await fetch('api/contacts/' + encodeURIComponent(contactId));
            if (!contactResponse.ok) {
                throw new Error('Unable to load contact for editing');
            }
            const contactPayload = await contactResponse.json();
            applyContactToForm(contactPayload.contact);
        }
    } catch (error) {
        console.error('Error loading page data:', error);
        alert('Error loading page data. Please try again.');
    }
});

function showParticipantModal() {
    document.getElementById('participantModal').style.display = 'block';
    loadParticipants();
}

function closeParticipantModal() {
    document.getElementById('participantModal').style.display = 'none';
}

async function loadParticipants() {
    try {
        const response = await fetch('api/participants');
        const participants = await response.json();
        const participantList = document.getElementById('participantList');
        while (participantList.firstChild) {
            participantList.removeChild(participantList.firstChild);
        }
        for (var i = 0; i < participants.participants.length; i++) {
            var p = participants.participants[i];
            var participantItem = document.createElement('div');
            participantItem.className = 'member-item';
            var participantInput = document.createElement('input');
            participantInput.type = 'checkbox';
            participantInput.id = 'participant-' + p._id;
            participantInput.name = 'participantId';
            participantInput.value = p._id;
            var participantLabel = document.createElement('label');
            participantLabel.htmlFor = participantInput.id;
            participantLabel.textContent = p.firstName + ' ' + p.lastName + ' (' + p.role + ')';
            participantItem.appendChild(participantInput);
            participantItem.appendChild(participantLabel);
            participantList.appendChild(participantItem);
        }
    } catch (error) {
        console.error('Error loading participants:', error);
    }
}

function addSelectedParticipant() {
    var selectedParticipants = Array.from(document.querySelectorAll('#participantList input:checked'));
    var deaconsSection = document.getElementById('deaconsSection');
    var existingInputs = Array.from(deaconsSection.querySelectorAll('input'));
    var existingIds = [];
    for (var i = 0; i < existingInputs.length; i++) {
        existingIds.push(existingInputs[i].value);
    }

    for (var j = 0; j < selectedParticipants.length; j++) {
        var sp = selectedParticipants[j];
        var isExisting = false;
        for (var k = 0; k < existingIds.length; k++) {
            if (existingIds[k] === sp.value) {
                isExisting = true;
                break;
            }
        }
        if (!isExisting) {
            var selectedParticipantLabel = sp.parentElement.querySelector('label');
            var participantName = selectedParticipantLabel ? selectedParticipantLabel.textContent : '';
            var participantItem = document.createElement('div');
            participantItem.className = 'member-item';
            var participantInput = document.createElement('input');
            participantInput.type = 'checkbox';
            participantInput.id = sp.id;
            participantInput.name = 'deaconId';
            participantInput.value = sp.value;
            participantInput.checked = true;
            var participantLabel = document.createElement('label');
            participantLabel.htmlFor = participantInput.id;
            participantLabel.textContent = participantName;
            participantItem.appendChild(participantInput);
            participantItem.appendChild(participantLabel);
            deaconsSection.appendChild(participantItem);
        }
    }
    closeParticipantModal();
}

var addParticipantBtn = document.getElementById('addParticipantBtn');
if (addParticipantBtn) {
    addParticipantBtn.addEventListener('click', showParticipantModal);
}

var closeParticipantModalBtn = document.getElementById('closeParticipantModalBtn');
if (closeParticipantModalBtn) {
    closeParticipantModalBtn.addEventListener('click', closeParticipantModal);
}

var addSelectedParticipantBtn = document.getElementById('addSelectedParticipantBtn');
if (addSelectedParticipantBtn) {
    addSelectedParticipantBtn.addEventListener('click', addSelectedParticipant);
}

// Form validation before submit (no async/fetch needed)
document.getElementById('contact-form').addEventListener('submit', function(event) {
    // Get all members and selected members
    var allMembers = Array.from(document.querySelectorAll('#membersSection input'));
    var selectedMembers = Array.from(document.querySelectorAll('#membersSection input:checked'));
    var selectedAssignments = Array.from(document.querySelectorAll('#deaconsSection input:checked'));
    var contactTypeElement = document.getElementById('contact-type');
    var contactType = contactTypeElement ? String(contactTypeElement.value || '').toLowerCase() : '';

    // Automatically select the single member if only one exists
    if (contactType !== 'note' && selectedMembers.length === 0 && allMembers.length === 1) {
        allMembers[0].checked = true;
        selectedMembers = [allMembers[0]];
    }

    // Notes may describe household knowledge without identifying contacted members.
    if (contactType !== 'note' && selectedMembers.length === 0) {
        event.preventDefault();
        alert('Please select at least one member.');
        return false;
    }

    // Require at least one checked assignment unless this is a note contact
    if (contactType !== 'note' && selectedAssignments.length === 0) {
        event.preventDefault();
        alert('Please select at least one person in Contacted by.');
        return false;
    }

    // Form submits to create or edit form route based on current mode.
    return true;
});




