// src/components/StudentCabinNotificationBell.jsx
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { cabinAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  getTrackedHolds,
  syncTrackedHoldStatuses,
  markTrackedHoldRead,
  markAllTrackedHoldsRead,
  HOLDS_UPDATED_EVENT
} from '../utils/cabinHoldStorage';

const formatTimeAgo = (isoDate) => {
  if (!isoDate) return '';
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(isoDate).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short'
  });
};

const formatDateOnly = (dateValue) => {
  if (!dateValue) return '—';
  try {
    return new Date(dateValue).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  } catch {
    return '—';
  }
};

const getEventMeta = (eventType) => {
  switch (eventType) {
    case 'confirmed':
    case 'booked':
      return {
        badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
        dot: 'bg-emerald-500',
        icon: '✓',
        iconBg: 'bg-emerald-100 text-emerald-700',
        label: 'Confirmed'
      };
    case 'renewed':
      return {
        badge: 'bg-blue-100 text-blue-800 border-blue-200',
        dot: 'bg-blue-500',
        icon: '↻',
        iconBg: 'bg-blue-100 text-blue-700',
        label: 'Renewed'
      };
    case 'expired':
    case 'cancelled':
    case 'released':
      return {
        badge: 'bg-red-100 text-red-800 border-red-200',
        dot: 'bg-red-500',
        icon: '!',
        iconBg: 'bg-red-100 text-red-700',
        label: eventType.charAt(0).toUpperCase() + eventType.slice(1)
      };
    case 'on_hold':
    default:
      return {
        badge: 'bg-amber-100 text-amber-800 border-amber-200',
        dot: 'bg-amber-500',
        icon: '⏳',
        iconBg: 'bg-amber-100 text-amber-700',
        label: 'On Hold'
      };
  }
};

const StudentCabinNotificationBell = () => {
  const { user, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const containerRef = useRef(null);

  const isLoggedStudent = isAuthenticated && user?.role === 'student';

  const [open, setOpen] = useState(false);
  const [serverNotifications, setServerNotifications] = useState([]);
  const [trackedHolds, setTrackedHolds] = useState(() => getTrackedHolds());
  const [selectedPass, setSelectedPass] = useState(null);

  const refreshData = useCallback(async () => {
    try {
      const localHolds = getTrackedHolds();
      if (localHolds.length > 0) {
        const res = await cabinAPI.checkTrackedHolds(
          localHolds.map((h) => ({ bookingId: h.bookingId, trackingToken: h.trackingToken }))
        );
        if (res.data?.success) {
          setTrackedHolds(syncTrackedHoldStatuses(res.data.bookings || []));
        } else {
          setTrackedHolds(localHolds);
        }
      } else {
        setTrackedHolds([]);
      }

      if (isLoggedStudent) {
        const stuRes = await cabinAPI.getStudentNotifications({ limit: 15 });
        if (stuRes.data?.success) {
          setServerNotifications(stuRes.data.notifications || []);
        }
      } else {
        setServerNotifications([]);
      }
    } catch {
      // Fail silently in navbar polling
    }
  }, [isLoggedStudent]);

  useEffect(() => {
    refreshData();
    const interval = setInterval(refreshData, 15000);
    const onLocalUpdate = () => setTrackedHolds(getTrackedHolds());
    window.addEventListener(HOLDS_UPDATED_EVENT, onLocalUpdate);
    return () => {
      clearInterval(interval);
      window.removeEventListener(HOLDS_UPDATED_EVENT, onLocalUpdate);
    };
  }, [refreshData]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Merge server notifications (for logged-in students) + browser tracked holds (deduped by bookingId)
  const items = useMemo(() => {
    const seenBookingIds = new Set();
    const merged = [];

    for (const n of serverNotifications) {
      if (n.data?.bookingId) {
        seenBookingIds.add(String(n.data.bookingId));
      }
      merged.push({
        id: n._id,
        source: 'server',
        bookingId: n.data?.bookingId,
        eventType: n.data?.eventType || 'confirmed',
        title: n.title,
        message: n.message,
        read: !!n.read,
        timestamp: n.createdAt,
        details: n.data || {}
      });
    }

    for (const h of trackedHolds) {
      if (seenBookingIds.has(String(h.bookingId))) continue;
      const status = h.status || h.lastSeenStatus || 'on_hold';
      const title =
        status === 'booked'
          ? `Seat Confirmed: Cabin ${h.cabinNumber}`
          : status === 'expired'
          ? `Hold Expired: Cabin ${h.cabinNumber}`
          : status === 'cancelled' || status === 'released'
          ? `Hold ${status === 'cancelled' ? 'Cancelled' : 'Released'}: Cabin ${h.cabinNumber}`
          : `24h Hold Active: Cabin ${h.cabinNumber}`;

      const message =
        status === 'booked'
          ? `Your cabin request for ${h.cabinNumber} (${h.planLabel} • ₹${h.monthlyFee}/mo) has been confirmed by the admin!`
          : status === 'expired'
          ? `Your 24-hour temporary hold on Cabin ${h.cabinNumber} has expired.`
          : status === 'cancelled' || status === 'released'
          ? `Cabin ${h.cabinNumber} has been marked available by the admin.`
          : `Call admin within 24 hours to confirm Cabin ${h.cabinNumber} (${h.planLabel}).`;

      merged.push({
        id: `local-${h.bookingId}`,
        source: 'local',
        bookingId: h.bookingId,
        eventType: status === 'booked' ? 'confirmed' : status,
        title,
        message,
        read: !h.unread,
        timestamp: h.statusUpdatedAt || h.savedAt,
        details: {
          cabinNumber: h.cabinNumber,
          studentName: h.studentName,
          planLabel: h.planLabel,
          monthlyFee: h.monthlyFee,
          joiningDate: h.joiningDate,
          confirmedAt: h.confirmedAt,
          nextRenewalDate: h.nextRenewalDate,
          holdExpiresAt: h.holdExpiresAt,
          status
        }
      });
    }

    return merged.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  }, [serverNotifications, trackedHolds]);

  const unreadCount = useMemo(
    () => items.filter((item) => !item.read).length,
    [items]
  );

  // Only render bell if user is logged in as student OR has tracked holds on this browser
  if (user?.role === 'admin' || (!isLoggedStudent && items.length === 0)) {
    return null;
  }

  const handleToggle = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) refreshData();
  };

  const handleItemClick = async (item) => {
    if (!item.read) {
      if (item.source === 'server') {
        try {
          await cabinAPI.markStudentNotificationRead(item.id);
          setServerNotifications((prev) =>
            prev.map((n) => (n._id === item.id ? { ...n, read: true } : n))
          );
        } catch {
          // ignore
        }
      } else if (item.bookingId) {
        markTrackedHoldRead(item.bookingId);
      }
    }
    setOpen(false);
    setSelectedPass(item);
  };

  const handleMarkAllRead = async () => {
    if (isLoggedStudent) {
      try {
        await cabinAPI.markAllStudentNotificationsRead();
        setServerNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      } catch {
        // ignore
      }
    }
    markAllTrackedHoldsRead();
  };

  const hasUnreadConfirmed = items.some(
    (item) => !item.read && (item.eventType === 'confirmed' || item.eventType === 'booked')
  );

  return (
    <>
      <div className="relative" ref={containerRef}>
        <button
          type="button"
          onClick={handleToggle}
          aria-label="Library Cabin Status Notifications"
          title="My Cabin Notifications"
          className="relative p-2 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 transition-colors focus:outline-none"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
            />
          </svg>
          {unreadCount > 0 && (
            <span
              className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-white text-[10px] font-bold flex items-center justify-center shadow ${
                hasUnreadConfirmed ? 'bg-emerald-600' : 'bg-blue-600'
              }`}
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>

        {open && (
          <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-2xl shadow-2xl border border-gray-200 z-50 overflow-hidden">
            <div className="px-4 py-3.5 bg-gradient-to-r from-[#0b4d82] to-blue-900 text-white flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold">My Cabin Updates</h4>
                <p className="text-[11px] text-blue-100">
                  {unreadCount > 0
                    ? `${unreadCount} new notification(s)`
                    : 'Live booking status updates'}
                </p>
              </div>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="text-xs font-semibold text-blue-100 hover:text-white underline"
                >
                  Mark all read
                </button>
              )}
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-gray-100">
              {items.length === 0 ? (
                <div className="p-6 text-center text-sm text-gray-500">
                  No cabin notifications yet. Book a Library Cabin to receive live status updates here.
                </div>
              ) : (
                items.map((item) => {
                  const meta = getEventMeta(item.eventType);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleItemClick(item)}
                      className={`w-full text-left px-4 py-3.5 hover:bg-gray-50 transition-colors flex items-start gap-3 ${
                        !item.read ? 'bg-blue-50/60' : 'bg-white'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5 ${meta.iconBg}`}
                      >
                        {meta.icon}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-bold text-gray-900 truncate">
                            {item.title}
                          </p>
                          <span className="text-[11px] text-gray-400 flex-shrink-0">
                            {formatTimeAgo(item.timestamp)}
                          </span>
                        </div>
                        <p className="text-xs text-gray-600 mt-0.5 leading-relaxed">
                          {item.message}
                        </p>
                        <div className="mt-1.5 flex items-center gap-2">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.badge}`}
                          >
                            {meta.label}
                          </span>
                          {!item.read && (
                            <span className="text-[10px] font-semibold text-blue-700">
                              • New
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="px-4 py-2.5 bg-gray-50 border-t border-gray-100 text-center">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate('/library-cabins');
                }}
                className="text-xs font-semibold text-blue-700 hover:text-blue-900"
              >
                Open Library Cabins Page →
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Professional Seat Confirmation / Status Pass Modal */}
      {selectedPass && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div
              className={`px-6 py-5 text-white flex items-center justify-between ${
                selectedPass.eventType === 'confirmed' || selectedPass.eventType === 'booked'
                  ? 'bg-gradient-to-r from-emerald-600 to-emerald-800'
                  : selectedPass.eventType === 'expired' ||
                    selectedPass.eventType === 'cancelled' ||
                    selectedPass.eventType === 'released'
                  ? 'bg-gradient-to-r from-red-600 to-red-800'
                  : 'bg-gradient-to-r from-[#0b4d82] to-blue-900'
              }`}
            >
              <div>
                <p className="text-xs uppercase tracking-wider text-white/80 font-semibold">
                  Sharma Institute – Library Pass
                </p>
                <h3 className="text-xl font-bold mt-0.5">{selectedPass.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPass(null)}
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4 text-sm">
              <p className="text-gray-700 leading-relaxed">{selectedPass.message}</p>

              <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 space-y-2">
                {selectedPass.details?.cabinNumber && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Cabin Number:</span>
                    <span className="font-bold text-gray-900">
                      {selectedPass.details.cabinNumber}
                    </span>
                  </div>
                )}
                {selectedPass.details?.planLabel && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Monthly Plan:</span>
                    <span className="font-semibold text-gray-900">
                      {selectedPass.details.planLabel} (₹{selectedPass.details.monthlyFee}/mo)
                    </span>
                  </div>
                )}
                {selectedPass.details?.joiningDate && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Joining Date:</span>
                    <span className="font-medium text-gray-900">
                      {formatDateOnly(selectedPass.details.joiningDate)}
                    </span>
                  </div>
                )}
                {selectedPass.details?.confirmedAt && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Confirmed On:</span>
                    <span className="font-medium text-emerald-700">
                      {formatDateOnly(selectedPass.details.confirmedAt)}
                    </span>
                  </div>
                )}
                {selectedPass.details?.nextRenewalDate &&
                  (selectedPass.eventType === 'confirmed' ||
                    selectedPass.eventType === 'booked' ||
                    selectedPass.eventType === 'renewed') && (
                    <div className="flex justify-between">
                      <span className="text-gray-500">Next Renewal Date:</span>
                      <span className="font-bold text-blue-900">
                        {formatDateOnly(selectedPass.details.nextRenewalDate)}
                      </span>
                    </div>
                  )}
              </div>

              <div className="text-xs text-gray-500 bg-blue-50/70 border border-blue-100 rounded-lg p-3">
                <strong>Library Address:</strong> 1st Floor, Above Sharma Institute, Ramanagar, Ramgarh.
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPass(null);
                    navigate('/library-cabins');
                  }}
                  className="px-4 py-2 rounded-lg border border-blue-200 text-blue-700 hover:bg-blue-50 font-semibold text-sm"
                >
                  View Library Cabins
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPass(null)}
                  className="px-5 py-2 rounded-lg bg-gray-900 hover:bg-gray-800 text-white font-medium text-sm"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default StudentCabinNotificationBell;
