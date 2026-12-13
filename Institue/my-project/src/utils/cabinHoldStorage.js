// src/utils/cabinHoldStorage.js
const STORAGE_KEY = 'sharma_library_tracked_holds';
export const HOLDS_UPDATED_EVENT = 'library-holds-updated';

export const getTrackedHolds = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const saveTrackedHold = (holdEntry) => {
  if (!holdEntry?.bookingId || !holdEntry?.trackingToken) return;
  const current = getTrackedHolds().filter(
    (h) => String(h.bookingId) !== String(holdEntry.bookingId)
  );
  const next = [
    {
      ...holdEntry,
      lastSeenStatus: holdEntry.lastSeenStatus || 'on_hold',
      unread: false,
      dismissed: false,
      savedAt: new Date().toISOString()
    },
    ...current
  ].slice(0, 10);

  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(HOLDS_UPDATED_EVENT));
};

export const syncTrackedHoldStatuses = (serverBookings = []) => {
  const current = getTrackedHolds();
  if (current.length === 0) return current;

  const byId = new Map(serverBookings.map((b) => [String(b.bookingId), b]));
  let changed = false;

  const updated = current.map((item) => {
    const live = byId.get(String(item.bookingId));
    if (!live) return item;

    const statusChanged = item.lastSeenStatus !== live.status;
    const confirmedChanged = (item.confirmedAt || null) !== (live.confirmedAt || null);
    const renewalChanged = (item.nextRenewalDate || null) !== (live.nextRenewalDate || null);
    if (statusChanged || confirmedChanged || renewalChanged) {
      changed = true;
    }

    return {
      ...item,
      cabinNumber: live.cabinNumber || item.cabinNumber,
      studentName: live.studentName || item.studentName,
      planLabel: live.planLabel || item.planLabel,
      monthlyFee: live.monthlyFee ?? item.monthlyFee,
      joiningDate: live.joiningDate || item.joiningDate,
      holdExpiresAt: live.holdExpiresAt || item.holdExpiresAt,
      confirmedAt: live.confirmedAt || item.confirmedAt,
      nextRenewalDate: live.nextRenewalDate || item.nextRenewalDate,
      releasedAt: live.releasedAt || item.releasedAt,
      status: live.status,
      lastSeenStatus: live.status,
      unread: statusChanged && live.status !== 'on_hold' ? true : item.unread,
      dismissed: statusChanged && live.status === 'booked' ? false : item.dismissed,
      statusUpdatedAt: statusChanged ? new Date().toISOString() : item.statusUpdatedAt || item.savedAt
    };
  });

  if (changed) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(new Event(HOLDS_UPDATED_EVENT));
  }

  return updated;
};

export const markTrackedHoldRead = (bookingId) => {
  const current = getTrackedHolds();
  const next = current.map((item) =>
    String(item.bookingId) === String(bookingId) ? { ...item, unread: false } : item
  );
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(HOLDS_UPDATED_EVENT));
};

export const markAllTrackedHoldsRead = () => {
  const current = getTrackedHolds();
  const next = current.map((item) => ({ ...item, unread: false }));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(HOLDS_UPDATED_EVENT));
};

export const dismissTrackedHold = (bookingId) => {
  const current = getTrackedHolds().filter(
    (item) => String(item.bookingId) !== String(bookingId)
  );
  localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  window.dispatchEvent(new Event(HOLDS_UPDATED_EVENT));
};

export const clearTrackedHolds = () => {
  localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event(HOLDS_UPDATED_EVENT));
};
