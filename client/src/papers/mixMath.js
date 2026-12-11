// Arithmetic of the "how many of each type / difficulty" panel (pure, tested).

export const countTotal = (counts) => Object.values(counts || {}).reduce((a, b) => a + (Number(b) || 0), 0);

/** Splits `room` slots 30 / 50 / 20 % over easy / medium / hard (whole numbers that add up to room). */
export function balancedLevels(room) {
    const easy = Math.round(room * 0.3);
    const hard = Math.round(room * 0.2);
    return { easy, medium: Math.max(0, room - easy - hard), hard };
}

/** True when the numbers asked for do not fit in the empty slots (auto-fill is then disabled). */
export function mixTooBig({ typesOn, typeCounts, levelsOn, levelCounts, roomOther, roomAll }) {
    return (typesOn && countTotal(typeCounts) > roomOther) || (levelsOn && countTotal(levelCounts) > roomAll);
}
