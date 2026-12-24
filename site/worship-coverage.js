export const SEAT_ROWS = [
  { firstAisle: 1, lastAisle: 7, firstSectionIndex: 0 },
  { firstAisle: 8, lastAisle: 16, firstSectionIndex: 6 }
];

const FRONT_TO_BACK_AISLE = {
  1: 8,
  2: 9,
  3: 11,
  4: 12,
  5: 13,
  6: 15,
  7: 16
};

function getPositionDetails(positionId) {
  const match = /^(\d+)-[^-]+(?:-([AB]))?$/.exec(String(positionId || ''));
  if (!match) {
    return null;
  }
  const aisle = Number(match[1]);
  return aisle >= 1 && aisle <= 16 ? { aisle, side: match[2] || null } : null;
}

export function isWorshipPosition(positionId) {
  return getPositionDetails(positionId) !== null;
}

export function getServingSectionCoverage(positionId, assignedPositionIds) {
  const primarySections = new Set();
  const additionalSections = new Set();
  const current = getPositionDetails(positionId);
  if (!current) {
    return { primarySections, additionalSections };
  }

  const assignedPositions = Array.from(new Set(
    (Array.isArray(assignedPositionIds) ? assignedPositionIds : [])
      .filter(Boolean)
      .map(String)
  ));
  if (!assignedPositions.includes(String(positionId))) {
    assignedPositions.push(String(positionId));
  }

  const occupiedAisles = new Set();
  let assignedAtAisle = 0;
  for (const assignedPositionId of assignedPositions) {
    const details = getPositionDetails(assignedPositionId);
    if (!details) {
      continue;
    }
    occupiedAisles.add(details.aisle);
    if (details.aisle === current.aisle) {
      assignedAtAisle += 1;
    }
  }

  const row = SEAT_ROWS.find(({ firstAisle, lastAisle }) =>
    current.aisle >= firstAisle && current.aisle <= lastAisle
  );
  const primaryDirections = current.side ? [current.side === 'A' ? -1 : 1] : [-1, 1];
  const directions = assignedAtAisle > 1 && current.side
    ? primaryDirections
    : [-1, 1];

  const addAisleSections = (sections, coverageRow, startAisle, coverageDirections) => {
    for (const direction of coverageDirections) {
      const sectionAisle = direction < 0 ? startAisle - 1 : startAisle;
      if (sectionAisle >= coverageRow.firstAisle && sectionAisle < coverageRow.lastAisle) {
        sections.add(coverageRow.firstSectionIndex + sectionAisle - coverageRow.firstAisle);
      }
    }
  };

  addAisleSections(primarySections, row, current.aisle, primaryDirections);
  addAisleSections(additionalSections, row, current.aisle,
    directions.filter(direction => !primaryDirections.includes(direction)));
  const backAisle = FRONT_TO_BACK_AISLE[current.aisle];
  if (backAisle && !occupiedAisles.has(backAisle)) {
    addAisleSections(additionalSections, SEAT_ROWS[1], backAisle, directions);
  }
  return { primarySections, additionalSections };
}

export function getServingSections(positionId, assignedPositionIds) {
  const { primarySections, additionalSections } = getServingSectionCoverage(positionId, assignedPositionIds);
  return new Set([...primarySections, ...additionalSections]);
}

export function isWorshipCoverageBalanced(assignments) {
  const positions = assignments.filter(assignment => assignment.positionId && assignment.memberId);
  const assignedPositionIds = positions.map(assignment => assignment.positionId);
  const coveredSections = new Set();
  const sectionsByMember = new Map();
  for (const { positionId, memberId } of positions) {
    if (!sectionsByMember.has(memberId)) {
      sectionsByMember.set(memberId, new Set());
    }
    for (const section of getServingSections(positionId, assignedPositionIds)) {
      coveredSections.add(section);
      sectionsByMember.get(memberId).add(section);
    }
  }
  const totalSections = SEAT_ROWS.reduce((total, row) => total + row.lastAisle - row.firstAisle, 0);
  return coveredSections.size === totalSections
    && [...sectionsByMember.values()].every(sections => sections.size <= 2);
}
