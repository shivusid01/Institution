// src/components/StudentCabinNotificationBell.jsx
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation } from 'react-router-dom';
import { cabinAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { HOLDS_UPDATED_EVENT } from '../utils/cabinHoldStorage';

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
        icon: '✓',
        iconBg: 'bg-emerald-100 text-emerald-700',
        label: 'Confirmed'
      };
    case 'renewed':
      return {
        badge: 'bg-blue-100 text-blue-800 border-blue-200',
        icon: '↻',
        iconBg: 'bg-blue-100 text-blue-700',
        label: 'Renewed'
      };
    case 'expired':
    case 'cancelled':
    case 'released':
      return {
        badge: 'bg-red-100 text-red-800 border-red-200',
        icon: '!',
        iconBg: 'bg-red-100 text-red-700',
        label: eventType.charAt(0).toUpperCase() + eventType.slice(1)
      };
    case 'on_hold':
    default:
      return {
        badge: 'bg-amber-100 text-amber-800 border-amber-200',
        icon: '⏳',
        iconBg: 'bg-amber-100 text-amber-700',
        label: 'On Hold'
      };
  }
};

const StudentCabinNotificationBell = () => {
  const { user, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const containerRef = useRef(null);
  const seenNotifIdsRef = useRef(new Set());
  const initializedRef = useRef(false);

  const isLoggedStudent = isAuthenticated && user?.role === 'student';

  const [open, setOpen] = useState(false);
  const [serverNotifications, setServerNotifications] = useState([]);
  const [selectedPass, setSelectedPass] = useState(null);
  const [liveToast, setLiveToast] = useState(null);

  const refreshData = useCallback(async () => {
    if (!isLoggedStudent) {
      setServerNotifications([]);
      setLiveToast(null);
      seenNotifIdsRef.current = new Set();
      initializedRef.current = false;
      return;
    }

    try {
      const stuRes = await cabinAPI.getStudentNotifications({ limit: 20 });
      if (stuRes.data?.success) {
        const list = stuRes.data.notifications || [];
        setServerNotifications(list);

        if (!initializedRef.current) {
          list.forEach((n) => seenNotifIdsRef.current.add(String(n._id)));
          initializedRef.current = true;
          // Show toast for latest unread confirmation immediately after login/load if recent
          const latestUnreadConfirm = list.find(
            (n) => !n.read && (n.data?.eventType === 'confirmed' || n.data?.eventType === 'booked')
          );
          if (latestUnreadConfirm) {
            setLiveToast({
              id: latestUnreadConfirm._id,
              source: 'server',
              bookingId: latestUnreadConfirm.data?.bookingId,
              eventType: latestUnreadConfirm.data?.eventType || 'confirmed',
              title: latestUnreadConfirm.title,
              message: latestUnreadConfirm.message,
              read: false,
              timestamp: latestUnreadConfirm.createdAt,
              details: latestUnreadConfirm.data || {}
            });
          }
        } else {
          // Detect newly arrived unread notifications without page refresh
          const newlyArrived = list.find(
            (n) => !n.read && !seenNotifIdsRef.current.has(String(n._id))
          );
          list.forEach((n) => seenNotifIdsRef.current.add(String(n._id)));
          if (newlyArrived) {
            setLiveToast({
              id: newlyArrived._id,
              source: 'server',
              bookingId: newlyArrived.data?.bookingId,
              eventType: newlyArrived.data?.eventType || 'confirmed',
              title: newlyArrived.title,
              message: newlyArrived.message,
              read: false,
              timestamp: newlyArrived.createdAt,
              details: newlyArrived.data || {}
            });
            window.dispatchEvent(new Event(HOLDS_UPDATED_EVENT));
          }
        }
      }
    } catch {
      // Fail silently in navbar polling
    }
  }, [isLoggedStudent]);

  useEffect(() => {
    refreshData();
    if (!isLoggedStudent) return undefined;

    const interval = setInterval(refreshData, 5000);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshData();
      }
    };
    window.addEventListener('focus', refreshData);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', refreshData);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [isLoggedStudent, refreshData]);

  useEffect(() => {
    if (!liveToast) return undefined;
    const timer = setTimeout(() => setLiveToast(null), 10000);
    return () => clearTimeout(timer);
  }, [liveToast]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const items = useMemo(
    () =>
      serverNotifications.map((n) => ({
        id: n._id,
        source: 'server',
        bookingId: n.data?.bookingId,
        eventType: n.data?.eventType || 'confirmed',
        title: n.title,
        message: n.message,
        read: !!n.read,
        timestamp: n.createdAt,
        details: n.data || {}
      })),
    [serverNotifications]
  );

  const unreadCount = useMemo(
    () => items.filter((item) => !item.read).length,
    [items]
  );

  if (!isLoggedStudent) {
    return null;
  }

  const handleToggle = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) refreshData();
  };

  const handleItemClick = async (item) => {
    if (!item.read) {
      try {
        await cabinAPI.markStudentNotificationRead(item.id);
        setServerNotifications((prev) =>
          prev.map((n) => (n._id === item.id ? { ...n, read: true } : n))
        );
      } catch {
        // ignore
      }
    }
    setLiveToast(null);
    setOpen(false);
    setSelectedPass(item);
  };

  const handleMarkAllRead = async () => {
    try {
      await cabinAPI.markAllStudentNotificationsRead();
      setServerNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setLiveToast(null);
    } catch {
      // ignore
    }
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

      {/* Live Floating Toast Alert when Admin confirms/updates booking without page refresh */}
      {liveToast &&
        createPortal(
          <div
            className="fixed bottom-5 right-5 z-[60] w-80 sm:w-96 bg-white rounded-2xl shadow-2xl border-2 border-emerald-400 overflow-hidden"
            role="status"
            aria-live="polite"
          >
            <div className="bg-gradient-to-r from-emerald-600 to-emerald-800 px-4 py-2.5 text-white flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider">
                Library Cabin Update
              </span>
              <button
                type="button"
                onClick={() => setLiveToast(null)}
                className="text-white/80 hover:text-white text-xs font-bold"
                aria-label="Dismiss notification"
              >
                ✕
              </button>
            </div>
            <div className="p-4 space-y-2.5">
              <h4 className="font-bold text-gray-900 text-sm">{liveToast.title}</h4>
              <p className="text-xs text-gray-600 leading-relaxed">{liveToast.message}</p>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setLiveToast(null)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-gray-600 hover:bg-gray-100"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  onClick={() => handleItemClick(liveToast)}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  View Seat Pass
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Professional Seat Confirmation / Status Pass Modal */}
      {selectedPass &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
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
                    Sharma Library – Seat Pass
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
                      if (location.pathname !== '/library-cabins') {
                        navigate('/library-cabins');
                      }
                      setTimeout(() => {
                        const el = document.getElementById('cabin-availability');
                        if (el) {
                          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        } else {
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }
                      }, 120);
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
          </div>,
          document.body
        )}
    </>
  );
};

export default StudentCabinNotificationBell;
