// src/pages/admin/ManageCabins.jsx
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { cabinAPI } from '../../services/api';

const DEFAULT_PLANS = [
  { label: '3 Hours', hours: 3, monthlyFee: 250 },
  { label: '4 Hours', hours: 4, monthlyFee: 300 },
  { label: '6 Hours', hours: 6, monthlyFee: 500 },
  { label: '8 Hours', hours: 8, monthlyFee: 600 },
  { label: '10 Hours', hours: 10, monthlyFee: 700 },
  { label: '12 Hours', hours: 12, monthlyFee: 800 }
];

const SHIFTS = ['All', 'Morning', 'Day', 'Evening', 'Full Shift'];

const getTodayDateString = () => {
  const now = new Date();
  const offsetMs = 5.5 * 60 * 60 * 1000;
  return new Date(now.getTime() + offsetMs).toISOString().split('T')[0];
};

const toDateInputValue = (dateValue) => {
  if (!dateValue) return getTodayDateString();
  try {
    return new Date(dateValue).toISOString().split('T')[0];
  } catch {
    return getTodayDateString();
  }
};

const formatDateTime = (dateValue) => {
  if (!dateValue) return '—';
  try {
    return new Date(dateValue).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return '—';
  }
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

const addOneMonthString = (dateStr) => {
  const base = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return getTodayDateString();
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth();
  const day = base.getUTCDate();
  const targetMonthIndex = month + 1;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = targetMonthIndex % 12;
  const daysInMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clamped = Math.min(day, daysInMonth);
  return new Date(Date.UTC(targetYear, normalizedMonth, clamped)).toISOString().split('T')[0];
};

const formatCountdown = (expiresAt, nowMs) => {
  if (!expiresAt) return '—';
  const diff = new Date(expiresAt).getTime() - nowMs;
  if (diff <= 0) return 'Expired (Syncing...)';
  const totalSeconds = Math.floor(diff / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
};

const ManageCabins = () => {
  const [stats, setStats] = useState({
    totalCabins: 0,
    availableCabins: 0,
    onHoldCabins: 0,
    bookedCabins: 0,
    renewalDueSoon: 0,
    renewalExpired: 0,
    renewalDue: 0,
    expiredBookings: 0
  });
  const [cabins, setCabins] = useState([]);
  const [allBookings, setAllBookings] = useState([]);
  const [expiredHolds, setExpiredHolds] = useState([]);
  const [logs, setLogs] = useState([]);
  const [plans, setPlans] = useState(DEFAULT_PLANS);
  const [reminderDays, setReminderDays] = useState(() => {
    const saved = parseInt(localStorage.getItem('cabinReminderDays') || '5', 10);
    return Number.isInteger(saved) && saved >= 1 && saved <= 30 ? saved : 5;
  });

  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [banner, setBanner] = useState({ type: '', text: '' });

  // Live clock for 24-hour hold countdowns
  const [nowMs, setNowMs] = useState(Date.now());

  // Tabs & filters
  const [activeTab, setActiveTab] = useState('cabins'); // 'cabins' | 'requests' | 'expired' | 'logs'
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'available' | 'on_hold' | 'booked' | 'renewal_due'
  const [requestStatusFilter, setRequestStatusFilter] = useState('all'); // 'all' | 'on_hold' | 'booked' | 'expired' | 'cancelled' | 'released'
  const [searchTerm, setSearchTerm] = useState('');
  const [logActionFilter, setLogActionFilter] = useState('all');

  const [searchParams, setSearchParams] = useSearchParams();

  // View Complete Record Modal
  const [recordModal, setRecordModal] = useState({
    open: false,
    loading: false,
    booking: null
  });

  // Particular Cabin Hold Confirmation Modal (opened from Notification click)
  const [holdReviewModal, setHoldReviewModal] = useState({
    open: false,
    cabin: null
  });

  // Add Seat Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addMode, setAddMode] = useState('single'); // 'single' | 'set_total' | 'bulk_add'
  const [addForm, setAddForm] = useState({
    cabinNumber: '',
    targetTotal: '20',
    count: '5',
    prefix: 'C-',
    shift: 'All'
  });

  // Booking / Hold / Edit / Override Modal
  const [bookingModal, setBookingModal] = useState({
    open: false,
    mode: 'book', // 'book' | 'hold' | 'edit' | 'cabin_meta'
    cabin: null,
    booking: null
  });
  const [bookingForm, setBookingForm] = useState({
    studentName: '',
    mobileNumber: '',
    planLabel: '3 Hours',
    joiningDate: getTodayDateString(),
    nextRenewalDate: addOneMonthString(getTodayDateString()),
    preferredShift: 'All',
    notes: '',
    cabinNumber: '',
    cabinShift: 'All'
  });

  // Renewal Modal
  const [renewalModal, setRenewalModal] = useState({
    open: false,
    cabin: null,
    booking: null
  });
  const [renewalForm, setRenewalForm] = useState({
    planLabel: '3 Hours',
    amountPaid: '250',
    newRenewalDate: addOneMonthString(getTodayDateString()),
    paymentMethod: 'Cash / Offline',
    remarks: ''
  });

  // Restore Expired Hold Modal
  const [restoreModal, setRestoreModal] = useState({
    open: false,
    expiredBooking: null,
    targetCabinId: '',
    targetStatus: 'booked'
  });

  // Reusable Confirmation Dialog (No Accidental Deletion / Status Changes)
  const [confirmDialog, setConfirmDialog] = useState({
    open: false,
    title: '',
    message: '',
    confirmLabel: 'Confirm',
    confirmTone: 'blue', // 'blue' | 'red' | 'emerald'
    onConfirm: null
  });

  const showMessage = (type, text) => {
    setBanner({ type, text });
    setTimeout(() => {
      setBanner((prev) => (prev.text === text ? { type: '', text: '' } : prev));
    }, 6000);
  };

  const fetchDashboard = useCallback(async (silent = false, customReminderDays = reminderDays) => {
    try {
      if (!silent) setLoading(true);
      const response = await cabinAPI.getAdminDashboard({ reminderDays: customReminderDays });
      if (response.data?.success) {
        setStats(response.data.stats);
        setCabins(response.data.cabins || []);
        setAllBookings(response.data.allBookings || []);
        setExpiredHolds(response.data.expiredHolds || []);
        setLogs(response.data.recentLogs || []);
        if (Array.isArray(response.data.plans) && response.data.plans.length > 0) {
          setPlans(response.data.plans);
        }
      }
    } catch (error) {
      console.error('Error loading admin cabin dashboard:', error);
      showMessage(
        'error',
        error.response?.data?.message || 'Failed to load library cabin management data.'
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }, [reminderDays]);

  useEffect(() => {
    fetchDashboard(false);
    const poll = setInterval(() => fetchDashboard(true), 30000);
    return () => clearInterval(poll);
  }, [fetchDashboard]);

  useEffect(() => {
    const ticker = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(ticker);
  }, []);

  // Open particular cabin confirmation modal when arriving from an admin notification
  useEffect(() => {
    if (loading) return;
    const targetCabinId = searchParams.get('cabinId');
    const targetBookingId = searchParams.get('bookingId');
    if (!targetCabinId && !targetBookingId) return;

    const matchedCabin = cabins.find(
      (c) =>
        (targetCabinId && String(c._id) === String(targetCabinId)) ||
        (targetBookingId && String(c.currentBooking?._id) === String(targetBookingId))
    );

    if (matchedCabin && matchedCabin.status === 'on_hold' && matchedCabin.currentBooking) {
      setActiveTab('cabins');
      setStatusFilter('all');
      setSearchTerm('');
      setHoldReviewModal({ open: true, cabin: matchedCabin });
    } else if (targetBookingId) {
      handleOpenRecordModal(targetBookingId);
    } else if (matchedCabin) {
      setActiveTab('cabins');
      setStatusFilter('all');
      setSearchTerm(matchedCabin.cabinNumber || '');
    }

    setSearchParams({}, { replace: true });
  }, [loading, cabins, searchParams, setSearchParams]);

  const availableCabinsList = useMemo(
    () => cabins.filter((c) => c.status === 'available'),
    [cabins]
  );

  const filteredCabins = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return cabins.filter((cabin) => {
      if (statusFilter === 'available' && cabin.status !== 'available') return false;
      if (statusFilter === 'on_hold' && cabin.status !== 'on_hold') return false;
      if (statusFilter === 'booked' && cabin.status !== 'booked') return false;
      if (statusFilter === 'renewal_due') {
        const rs = cabin.currentBooking?.renewalStatus;
        if (cabin.status !== 'booked' || (rs !== 'due_soon' && rs !== 'expired')) {
          return false;
        }
      }

      if (!query) return true;
      const matchCabin = cabin.cabinNumber?.toLowerCase().includes(query);
      const matchStudent = cabin.currentBooking?.studentName?.toLowerCase().includes(query);
      const matchMobile = cabin.currentBooking?.mobileNumber?.includes(query);
      return matchCabin || matchStudent || matchMobile;
    });
  }, [cabins, statusFilter, searchTerm]);

  const filteredRequests = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return allBookings.filter((b) => {
      if (requestStatusFilter !== 'all' && b.status !== requestStatusFilter) return false;
      if (!query) return true;
      return (
        b.cabinNumber?.toLowerCase().includes(query) ||
        b.studentName?.toLowerCase().includes(query) ||
        b.mobileNumber?.includes(query)
      );
    });
  }, [allBookings, requestStatusFilter, searchTerm]);

  const handleOpenRecordModal = async (bookingId) => {
    setRecordModal({ open: true, loading: true, booking: null });
    try {
      const res = await cabinAPI.getBookingById(bookingId);
      if (res.data?.success) {
        setRecordModal({ open: true, loading: false, booking: res.data.booking });
      }
    } catch (err) {
      showMessage('error', err.response?.data?.message || 'Failed to load full booking record.');
      setRecordModal({ open: false, loading: false, booking: null });
    }
  };

  const filteredLogs = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return logs.filter((log) => {
      if (logActionFilter !== 'all' && log.action !== logActionFilter) return false;
      if (!query) return true;
      return (
        log.cabinNumber?.toLowerCase().includes(query) ||
        log.studentName?.toLowerCase().includes(query) ||
        log.mobileNumber?.includes(query) ||
        log.details?.toLowerCase().includes(query)
      );
    });
  }, [logs, logActionFilter, searchTerm]);

  // =================== ADD SEAT HANDLERS ===================
  const handleAddCabinsSubmit = async (e) => {
    e.preventDefault();
    setActionBusy(true);
    try {
      const payload =
        addMode === 'single'
          ? { mode: 'single', cabinNumber: addForm.cabinNumber, shift: addForm.shift }
          : addMode === 'set_total'
          ? {
              mode: 'set_total',
              targetTotal: Number(addForm.targetTotal),
              prefix: addForm.prefix,
              shift: addForm.shift
            }
          : {
              mode: 'bulk_add',
              count: Number(addForm.count),
              prefix: addForm.prefix,
              shift: addForm.shift
            };

      const response = await cabinAPI.createCabins(payload);
      if (response.data?.success) {
        showMessage('success', response.data.message);
        setShowAddModal(false);
        setAddForm((prev) => ({ ...prev, cabinNumber: '' }));
        await fetchDashboard(true);
      }
    } catch (error) {
      showMessage('error', error.response?.data?.message || 'Failed to add cabin(s).');
    } finally {
      setActionBusy(false);
    }
  };

  // =================== STATUS & CONFIRMATION HANDLERS ===================
  const openConfirmation = ({ title, message, confirmLabel, confirmTone, onConfirm }) => {
    setConfirmDialog({
      open: true,
      title,
      message,
      confirmLabel,
      confirmTone,
      onConfirm
    });
  };

  const executeConfirmDialog = async () => {
    if (!confirmDialog.onConfirm) return;
    setActionBusy(true);
    try {
      await confirmDialog.onConfirm();
      setConfirmDialog((prev) => ({ ...prev, open: false, onConfirm: null }));
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmHold = (cabin) => {
    openConfirmation({
      title: `Confirm Booking — ${cabin.cabinNumber}`,
      message: `Confirm booking for ${cabin.currentBooking?.studentName || 'this student'} (${cabin.currentBooking?.mobileNumber || ''}) on ${cabin.currentBooking?.planLabel || ''}? This will stop the 24-hour hold countdown and start monthly renewal tracking.`,
      confirmLabel: 'Confirm Booking',
      confirmTone: 'emerald',
      onConfirm: async () => {
        try {
          const res = await cabinAPI.updateCabinStatus(cabin._id, { action: 'confirm' });
          if (res.data?.success) {
            showMessage('success', res.data.message);
            await fetchDashboard(true);
          }
        } catch (err) {
          showMessage('error', err.response?.data?.message || 'Failed to confirm booking.');
        }
      }
    });
  };

  const handleReleaseCabin = (cabin) => {
    const currentLabel = cabin.status === 'on_hold' ? 'On Hold' : 'Booked';
    openConfirmation({
      title: `Release Cabin — ${cabin.cabinNumber}`,
      message: `Are you sure you want to release ${cabin.cabinNumber} from "${currentLabel}" (${cabin.currentBooking?.studentName || 'Unknown'}) and mark it Available?`,
      confirmLabel: 'Mark Available',
      confirmTone: 'blue',
      onConfirm: async () => {
        try {
          const res = await cabinAPI.updateCabinStatus(cabin._id, { action: 'release' });
          if (res.data?.success) {
            showMessage('success', res.data.message);
            await fetchDashboard(true);
          }
        } catch (err) {
          showMessage('error', err.response?.data?.message || 'Failed to release cabin.');
        }
      }
    });
  };

  const handleDeleteCabin = (cabin) => {
    openConfirmation({
      title: `Delete Cabin — ${cabin.cabinNumber}`,
      message: `Are you sure you want to permanently delete cabin "${cabin.cabinNumber}"? This action cannot be undone.`,
      confirmLabel: 'Yes, Delete Cabin',
      confirmTone: 'red',
      onConfirm: async () => {
        try {
          const res = await cabinAPI.deleteCabin(cabin._id);
          if (res.data?.success) {
            showMessage('success', res.data.message);
            await fetchDashboard(true);
          }
        } catch (err) {
          showMessage('error', err.response?.data?.message || 'Failed to delete cabin.');
        }
      }
    });
  };

  // =================== BOOK / HOLD / EDIT MODAL ===================
  const openBookingModal = (mode, cabin) => {
    const booking = cabin.currentBooking;
    const todayStr = getTodayDateString();
    const joinStr = booking ? toDateInputValue(booking.joiningDate) : todayStr;
    const renewalStr = booking?.nextRenewalDate
      ? toDateInputValue(booking.nextRenewalDate)
      : addOneMonthString(joinStr);

    setBookingForm({
      studentName: booking?.studentName || '',
      mobileNumber: booking?.mobileNumber || '',
      planLabel: booking?.planLabel || '3 Hours',
      joiningDate: joinStr,
      nextRenewalDate: renewalStr,
      preferredShift: booking?.preferredShift || cabin.shift || 'All',
      notes: booking?.notes || '',
      cabinNumber: cabin.cabinNumber || '',
      cabinShift: cabin.shift || 'All'
    });

    setBookingModal({
      open: true,
      mode,
      cabin,
      booking: booking || null
    });
  };

  const handleBookingModalSubmit = async (e) => {
    e.preventDefault();
    const { mode, cabin, booking } = bookingModal;
    setActionBusy(true);

    try {
      if (mode === 'cabin_meta') {
        const res = await cabinAPI.updateCabinMeta(cabin._id, {
          cabinNumber: bookingForm.cabinNumber,
          shift: bookingForm.cabinShift
        });
        if (res.data?.success) {
          showMessage('success', res.data.message);
          setBookingModal({ open: false, mode: 'book', cabin: null, booking: null });
          await fetchDashboard(true);
        }
        return;
      }

      if (mode === 'edit' && booking) {
        const res = await cabinAPI.updateBookingDetails(booking._id, {
          studentName: bookingForm.studentName,
          mobileNumber: bookingForm.mobileNumber,
          planLabel: bookingForm.planLabel,
          joiningDate: bookingForm.joiningDate,
          nextRenewalDate: bookingForm.nextRenewalDate,
          preferredShift: bookingForm.preferredShift,
          notes: bookingForm.notes
        });
        if (res.data?.success) {
          showMessage('success', res.data.message);
          setBookingModal({ open: false, mode: 'book', cabin: null, booking: null });
          await fetchDashboard(true);
        }
        return;
      }

      // 'book' or 'hold'
      const res = await cabinAPI.updateCabinStatus(cabin._id, {
        action: mode,
        studentName: bookingForm.studentName,
        mobileNumber: bookingForm.mobileNumber,
        planLabel: bookingForm.planLabel,
        joiningDate: bookingForm.joiningDate,
        nextRenewalDate: mode === 'book' ? bookingForm.nextRenewalDate : undefined,
        preferredShift: bookingForm.preferredShift,
        notes: bookingForm.notes
      });
      if (res.data?.success) {
        showMessage('success', res.data.message);
        setBookingModal({ open: false, mode: 'book', cabin: null, booking: null });
        await fetchDashboard(true);
      }
    } catch (error) {
      showMessage('error', error.response?.data?.message || 'Operation failed.');
    } finally {
      setActionBusy(false);
    }
  };

  // =================== RENEWAL MODAL ===================
  const openRenewalModal = (cabin) => {
    const booking = cabin.currentBooking;
    if (!booking) return;
    const baseDate = booking.nextRenewalDate
      ? toDateInputValue(booking.nextRenewalDate)
      : getTodayDateString();
    const todayStr = getTodayDateString();
    const effectiveBase = baseDate > todayStr ? baseDate : todayStr;

    setRenewalForm({
      planLabel: booking.planLabel || '3 Hours',
      amountPaid: String(booking.monthlyFee || 250),
      newRenewalDate: addOneMonthString(effectiveBase),
      paymentMethod: 'Cash / Offline',
      remarks: ''
    });

    setRenewalModal({
      open: true,
      cabin,
      booking
    });
  };

  const handleRenewalSubmit = async (e) => {
    e.preventDefault();
    if (!renewalModal.booking) return;
    setActionBusy(true);
    try {
      const res = await cabinAPI.renewBooking(renewalModal.booking._id, {
        planLabel: renewalForm.planLabel,
        amountPaid: Number(renewalForm.amountPaid),
        newRenewalDate: renewalForm.newRenewalDate,
        paymentMethod: renewalForm.paymentMethod,
        remarks: renewalForm.remarks
      });
      if (res.data?.success) {
        showMessage('success', res.data.message);
        setRenewalModal({ open: false, cabin: null, booking: null });
        await fetchDashboard(true);
      }
    } catch (error) {
      showMessage('error', error.response?.data?.message || 'Failed to record renewal.');
    } finally {
      setActionBusy(false);
    }
  };

  // =================== RESTORE EXPIRED HOLD ===================
  const openRestoreModal = (expiredBooking) => {
    const matchingAvailable = availableCabinsList.find(
      (c) => String(c._id) === String(expiredBooking.cabinId)
    );
    const defaultCabinId = matchingAvailable
      ? matchingAvailable._id
      : availableCabinsList[0]?._id || '';

    setRestoreModal({
      open: true,
      expiredBooking,
      targetCabinId: defaultCabinId,
      targetStatus: 'booked'
    });
  };

  const handleRestoreSubmit = async (e) => {
    e.preventDefault();
    if (!restoreModal.targetCabinId || !restoreModal.expiredBooking) {
      showMessage('error', 'Please select an available cabin to assign.');
      return;
    }

    setActionBusy(true);
    try {
      const res = await cabinAPI.updateCabinStatus(restoreModal.targetCabinId, {
        action: 'restore_expired_hold',
        expiredBookingId: restoreModal.expiredBooking._id,
        targetStatus: restoreModal.targetStatus
      });
      if (res.data?.success) {
        showMessage('success', res.data.message);
        setRestoreModal({
          open: false,
          expiredBooking: null,
          targetCabinId: '',
          targetStatus: 'booked'
        });
        await fetchDashboard(true);
      }
    } catch (error) {
      showMessage('error', error.response?.data?.message || 'Failed to restore expired hold.');
    } finally {
      setActionBusy(false);
    }
  };

  const getRenewalBadge = (booking) => {
    if (!booking) return null;
    if (booking.renewalStatus === 'expired') {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-800 border border-red-300">
          Expired ({Math.abs(booking.daysRemaining)}d overdue)
        </span>
      );
    }
    if (booking.renewalStatus === 'due_soon') {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
          Renewal Due Soon ({booking.daysRemaining === 0 ? 'Today' : `${booking.daysRemaining}d left`})
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
        Active ({booking.daysRemaining}d left)
      </span>
    );
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600 mx-auto mb-4" />
          <p className="text-gray-600 font-medium">Loading Library Cabin Management...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-8 space-y-6 fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm text-blue-600 font-medium mb-1">
            <Link to="/admin/dashboard" className="hover:underline">
              ← Back to Admin Dashboard
            </Link>
            <span>•</span>
            <Link to="/library-cabins" className="hover:underline">
              View Public Page ↗
            </Link>
          </div>
          <h1 className="text-3xl font-bold text-gray-900">Library Cabin Management</h1>
          <p className="text-gray-600 text-sm mt-1">
            Private admin console for managing cabin seats, 24-hour holds, student records, renewals, and booking history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => fetchDashboard(true)}
            className="px-4 py-2.5 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 font-medium text-sm"
          >
            ↻ Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-blue-900 text-white font-semibold text-sm shadow-sm hover:shadow-md"
          >
            + Add Seat
          </button>
        </div>
      </div>

      {/* Status Banner */}
      {banner.text && (
        <div
          className={`p-4 rounded-xl border text-sm font-medium flex items-center justify-between gap-4 ${
            banner.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner({ type: '', text: '' })}
            className="text-xs font-bold opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* A. Admin Dashboard Statistics (6 Live Counters) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-gray-500">
            Total Cabins
          </div>
          <div className="text-3xl font-bold text-gray-900 mt-1">{stats.totalCabins}</div>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-emerald-200 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
            Available
          </div>
          <div className="text-3xl font-bold text-emerald-700 mt-1">{stats.availableCabins}</div>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-amber-200 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-amber-700">
            On Hold (24h)
          </div>
          <div className="text-3xl font-bold text-amber-700 mt-1">{stats.onHoldCabins}</div>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-red-200 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-red-700">Booked</div>
          <div className="text-3xl font-bold text-red-700 mt-1">{stats.bookedCabins}</div>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-purple-200 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-purple-700">
            Renewal Due
          </div>
          <div className="text-3xl font-bold text-purple-700 mt-1">{stats.renewalDue}</div>
          <div className="text-[11px] text-gray-500 mt-0.5">
            {stats.renewalDueSoon} due soon • {stats.renewalExpired} expired
          </div>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-600">
            Expired Bookings
          </div>
          <div className="text-3xl font-bold text-slate-800 mt-1">
            {stats.expiredBookings ?? expiredHolds.length}
          </div>
          <div className="text-[11px] text-gray-500 mt-0.5">24h auto-expired</div>
        </div>
      </div>

      {/* Main Navigation Tabs + Search */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('cabins')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                activeTab === 'cabins'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              🪑 Cabins Grid ({cabins.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('requests')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                activeTab === 'requests'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              📋 Booking Requests ({allBookings.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('expired')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                activeTab === 'expired'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              ⏰ Expired 24h Holds ({expiredHolds.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('logs')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                activeTab === 'logs'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              📜 History & Logs ({logs.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
            <div className="flex items-center gap-1.5 text-xs text-gray-600 bg-gray-50 px-2.5 py-1.5 rounded-lg border border-gray-200">
              <span className="font-medium">Alert Window:</span>
              <select
                value={reminderDays}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  setReminderDays(val);
                  localStorage.setItem('cabinReminderDays', String(val));
                  fetchDashboard(true, val);
                }}
                className="bg-transparent font-bold text-blue-800 outline-none"
                title="Days before renewal to trigger Renewal Due Soon alert"
              >
                {[3, 5, 7, 10].map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
            </div>

            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search cabin, student name, or mobile..."
              className="flex-1 lg:w-72 px-4 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>
        </div>

        {/* Status Filter Pills (on Cabins Tab) */}
        {activeTab === 'cabins' && (
          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-gray-100">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 mr-1">
              Filter:
            </span>
            {[
              { key: 'all', label: `All (${cabins.length})` },
              { key: 'available', label: `Available (${stats.availableCabins})` },
              { key: 'on_hold', label: `On Hold (${stats.onHoldCabins})` },
              { key: 'booked', label: `Booked (${stats.bookedCabins})` },
              { key: 'renewal_due', label: `Renewal Due / Expired (${stats.renewalDue})` }
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setStatusFilter(item.key)}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                  statusFilter === item.key
                    ? 'bg-blue-900 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* TAB 1: CABINS & PRIVATE STUDENT RECORDS */}
      {activeTab === 'cabins' && (
        <div>
          {filteredCabins.length === 0 ? (
            <div className="bg-white rounded-xl border border-dashed border-gray-300 p-10 text-center">
              <p className="text-lg font-semibold text-gray-800 mb-1">
                {cabins.length === 0
                  ? 'No library cabins added yet'
                  : 'No cabins match the selected filter'}
              </p>
              <p className="text-sm text-gray-600 mb-4">
                {cabins.length === 0
                  ? 'Click "+ Add Seat" to create a single cabin or generate cabins in bulk (e.g., C-01 to C-20).'
                  : 'Try clearing your search or selecting "All".'}
              </p>
              {cabins.length === 0 && (
                <button
                  type="button"
                  onClick={() => setShowAddModal(true)}
                  className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
                >
                  + Add Seat
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredCabins.map((cabin) => {
                const booking = cabin.currentBooking;
                const isAvailable = cabin.status === 'available';
                const isOnHold = cabin.status === 'on_hold';
                const isBooked = cabin.status === 'booked';

                return (
                  <div
                    key={cabin._id}
                    className={`bg-white rounded-xl shadow-sm border-2 p-5 flex flex-col justify-between transition-shadow hover:shadow-md ${
                      isAvailable
                        ? 'border-emerald-200'
                        : isOnHold
                        ? 'border-amber-300'
                        : booking?.renewalStatus === 'expired'
                        ? 'border-red-400'
                        : 'border-red-200'
                    }`}
                  >
                    <div>
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-2 pb-3 border-b border-gray-100">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-xl font-bold text-gray-900">
                              {cabin.cabinNumber}
                            </h3>
                            <button
                              type="button"
                              onClick={() => openBookingModal('cabin_meta', cabin)}
                              title="Edit cabin label or shift"
                              className="text-xs text-gray-400 hover:text-blue-600"
                            >
                              ✏️
                            </button>
                          </div>
                          <span className="text-xs text-gray-500 font-medium">
                            Shift: {cabin.shift || 'All'}
                          </span>
                        </div>

                        <span
                          className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wide ${
                            isAvailable
                              ? 'bg-emerald-100 text-emerald-800'
                              : isOnHold
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {isAvailable ? 'Available' : isOnHold ? 'On Hold' : 'Booked'}
                        </span>
                      </div>

                      {/* Body */}
                      {isAvailable && (
                        <div className="py-6 text-center text-sm text-gray-500">
                          <p className="font-medium text-emerald-700 mb-1">Seat is empty & ready</p>
                          <p className="text-xs">
                            Students can request a 24-hour hold online, or you can book/hold it manually below.
                          </p>
                        </div>
                      )}

                      {(isOnHold || isBooked) && booking && (
                        <div className="py-3 space-y-2 text-sm">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-gray-900 text-base">
                              {booking.studentName}
                            </span>
                            {isBooked && getRenewalBadge(booking)}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-gray-700">
                              📞 {booking.mobileNumber}
                            </span>
                            <a
                              href={`tel:+91${booking.mobileNumber}`}
                              className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium"
                            >
                              Call
                            </a>
                            <a
                              href={`https://wa.me/91${booking.mobileNumber}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-medium"
                            >
                              WhatsApp
                            </a>
                          </div>

                          <div className="bg-gray-50 rounded-lg p-3 text-xs space-y-1 border border-gray-100">
                            <div className="flex justify-between">
                              <span className="text-gray-500">Plan & Fee:</span>
                              <span className="font-semibold text-gray-900">
                                {booking.planLabel} • ₹{booking.monthlyFee}/mo
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-gray-500">Joining Date:</span>
                              <span className="font-medium text-gray-800">
                                {formatDateOnly(booking.joiningDate)}
                              </span>
                            </div>
                            {isOnHold && (
                              <>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Hold Created:</span>
                                  <span className="text-gray-700">
                                    {formatDateTime(cabin.holdCreatedAt || booking.holdCreatedAt)}
                                  </span>
                                </div>
                                <div className="flex justify-between items-center pt-1 border-t border-gray-200">
                                  <span className="text-amber-700 font-semibold">
                                    24h Countdown:
                                  </span>
                                  <span className="font-mono font-bold text-amber-800">
                                    {formatCountdown(cabin.holdExpiresAt || booking.holdExpiresAt, nowMs)}
                                  </span>
                                </div>
                              </>
                            )}
                            {isBooked && (
                              <>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Confirmed On:</span>
                                  <span className="text-gray-700">
                                    {formatDateOnly(booking.confirmedAt)}
                                  </span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Next Renewal:</span>
                                  <span
                                    className={`font-bold ${
                                      booking.renewalStatus === 'expired'
                                        ? 'text-red-700'
                                        : booking.renewalStatus === 'due_soon'
                                        ? 'text-amber-700'
                                        : 'text-gray-900'
                                    }`}
                                  >
                                    {formatDateOnly(booking.nextRenewalDate)}
                                  </span>
                                </div>
                              </>
                            )}
                            {booking.notes && (
                              <div className="pt-1 border-t border-gray-200 text-gray-600">
                                <strong>Note:</strong> {booking.notes}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Action Buttons */}
                    <div className="pt-3 border-t border-gray-100 flex flex-wrap gap-2">
                      {isAvailable && (
                        <>
                          <button
                            type="button"
                            onClick={() => openBookingModal('book', cabin)}
                            className="flex-1 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                          >
                            Confirm / Book
                          </button>
                          <button
                            type="button"
                            onClick={() => openBookingModal('hold', cabin)}
                            className="px-3 py-2 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-semibold"
                          >
                            Put On Hold
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCabin(cabin)}
                            className="px-3 py-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold"
                            title="Delete Cabin"
                          >
                            Delete
                          </button>
                        </>
                      )}

                      {isOnHold && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleConfirmHold(cabin)}
                            className="flex-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                          >
                            Confirm Booking
                          </button>
                          <button
                            type="button"
                            onClick={() => openBookingModal('edit', cabin)}
                            className="px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-semibold"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReleaseCabin(cabin)}
                            className="px-3 py-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold"
                          >
                            Release
                          </button>
                        </>
                      )}

                      {isBooked && (
                        <>
                          <button
                            type="button"
                            onClick={() => openRenewalModal(cabin)}
                            className="flex-1 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                          >
                            Renew Plan
                          </button>
                          <button
                            type="button"
                            onClick={() => openBookingModal('edit', cabin)}
                            className="px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-semibold"
                          >
                            Edit / Override
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReleaseCabin(cabin)}
                            className="px-3 py-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold"
                          >
                            Release
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 1B: BOOKING REQUESTS TABLE */}
      {activeTab === 'requests' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="p-5 border-b border-gray-100 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-gray-900">Booking Requests</h2>
              <p className="text-sm text-gray-600 mt-0.5">
                All student hold requests and bookings with live 24-hour remaining countdowns.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {[
                { key: 'all', label: 'All' },
                { key: 'on_hold', label: 'On Hold' },
                { key: 'booked', label: 'Confirmed / Booked' },
                { key: 'expired', label: 'Expired' },
                { key: 'cancelled', label: 'Cancelled' },
                { key: 'released', label: 'Released' }
              ].map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setRequestStatusFilter(s.key)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold ${
                    requestStatusFilter === s.key
                      ? 'bg-blue-900 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {filteredRequests.length === 0 ? (
            <div className="p-10 text-center text-gray-500 text-sm">
              No booking requests match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
                  <tr>
                    <th className="px-4 py-3">Student Name</th>
                    <th className="px-4 py-3">Mobile Number</th>
                    <th className="px-4 py-3">Cabin</th>
                    <th className="px-4 py-3">Fee Plan</th>
                    <th className="px-4 py-3">Monthly Fee</th>
                    <th className="px-4 py-3">Joining Date</th>
                    <th className="px-4 py-3">Hold Time</th>
                    <th className="px-4 py-3">Hold Expiry</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Remaining Time</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredRequests.map((reqItem) => {
                    const matchedCabin = cabins.find(
                      (c) =>
                        String(c._id) === String(reqItem.cabinId) &&
                        String(c.currentBooking?._id) === String(reqItem._id)
                    );
                    const isActiveOnHold = reqItem.status === 'on_hold' && !!matchedCabin;

                    return (
                      <tr key={reqItem._id} className="hover:bg-gray-50">
                        <td className="px-4 py-3 font-semibold text-gray-900 whitespace-nowrap">
                          {reqItem.studentName}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <a
                            href={`tel:+91${reqItem.mobileNumber}`}
                            className="text-blue-700 hover:underline font-medium"
                          >
                            {reqItem.mobileNumber}
                          </a>
                        </td>
                        <td className="px-4 py-3 font-bold text-gray-900 whitespace-nowrap">
                          {reqItem.cabinNumber}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">{reqItem.planLabel}</td>
                        <td className="px-4 py-3 font-semibold whitespace-nowrap">
                          ₹{reqItem.monthlyFee}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {formatDateOnly(reqItem.joiningDate)}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-600 whitespace-nowrap">
                          {formatDateTime(reqItem.holdCreatedAt || reqItem.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-600 whitespace-nowrap">
                          {reqItem.holdExpiresAt ? formatDateTime(reqItem.holdExpiresAt) : '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-bold capitalize ${
                              reqItem.status === 'on_hold'
                                ? 'bg-amber-100 text-amber-800'
                                : reqItem.status === 'booked'
                                ? 'bg-emerald-100 text-emerald-800'
                                : reqItem.status === 'expired'
                                ? 'bg-red-100 text-red-800'
                                : 'bg-gray-100 text-gray-700'
                            }`}
                          >
                            {reqItem.status === 'booked'
                              ? 'Confirmed'
                              : reqItem.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {isActiveOnHold ? (
                            <span className="font-mono font-bold text-amber-800 text-xs">
                              {formatCountdown(reqItem.holdExpiresAt, nowMs)}
                            </span>
                          ) : reqItem.status === 'booked' ? (
                            <span className="text-xs text-emerald-700 font-medium">
                              Timer Stopped
                            </span>
                          ) : (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          {isActiveOnHold && matchedCabin && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleConfirmHold(matchedCabin)}
                                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReleaseCabin(matchedCabin)}
                                className="px-2.5 py-1 rounded bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold"
                              >
                                Cancel
                              </button>
                            </>
                          )}
                          {matchedCabin && (
                            <button
                              type="button"
                              onClick={() => openBookingModal('edit', matchedCabin)}
                              className="px-2.5 py-1 rounded bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-semibold"
                            >
                              Edit
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenRecordModal(reqItem._id)}
                            className="px-2.5 py-1 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold"
                          >
                            View Record
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: EXPIRED 24-HOUR HOLDS RECOVERY */}
      {activeTab === 'expired' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="p-5 border-b border-gray-100">
            <h2 className="text-lg font-bold text-gray-900">
              Expired 24-Hour Hold Requests (Late-Caller Override)
            </h2>
            <p className="text-sm text-gray-600 mt-0.5">
              If a student calls after their 24-hour temporary hold expired, you can confirm or re-assign them to an available cabin here.
            </p>
          </div>

          {expiredHolds.length === 0 ? (
            <div className="p-10 text-center text-gray-500 text-sm">
              No expired 24-hour holds found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
                  <tr>
                    <th className="px-5 py-3">Original Cabin</th>
                    <th className="px-5 py-3">Student Details</th>
                    <th className="px-5 py-3">Plan & Joining</th>
                    <th className="px-5 py-3">Expired At</th>
                    <th className="px-5 py-3 text-right">Manual Override</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {expiredHolds.map((item) => (
                    <tr key={item._id} className="hover:bg-gray-50">
                      <td className="px-5 py-4 font-bold text-gray-900">{item.cabinNumber}</td>
                      <td className="px-5 py-4">
                        <div className="font-semibold text-gray-900">{item.studentName}</div>
                        <div className="text-xs text-gray-500">📞 {item.mobileNumber}</div>
                      </td>
                      <td className="px-5 py-4">
                        <div className="font-medium text-gray-800">
                          {item.planLabel} (₹{item.monthlyFee}/mo)
                        </div>
                        <div className="text-xs text-gray-500">
                          Joining: {formatDateOnly(item.joiningDate)}
                        </div>
                      </td>
                      <td className="px-5 py-4 text-xs text-red-700 font-medium">
                        {formatDateTime(item.holdExpiresAt || item.releasedAt)}
                      </td>
                      <td className="px-5 py-4 text-right">
                        <button
                          type="button"
                          disabled={availableCabinsList.length === 0}
                          onClick={() => openRestoreModal(item)}
                          className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          Restore / Assign Cabin
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: BOOKING HISTORY & ACTIVITY LOGS */}
      {activeTab === 'logs' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="p-5 border-b border-gray-100 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-gray-900">Booking History & Audit Logs</h2>
              <p className="text-sm text-gray-600 mt-0.5">
                Complete history of bookings, 24h holds, automatic expiries, cancellations, releases, and renewals.
              </p>
            </div>
            <select
              value={logActionFilter}
              onChange={(e) => setLogActionFilter(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
            >
              <option value="all">All Actions</option>
              <option value="hold_requested">Hold Requested</option>
              <option value="booking_confirmed">Booking Confirmed</option>
              <option value="hold_expired">Hold Expired (Auto)</option>
              <option value="cabin_released">Cabin Released / Cancelled</option>
              <option value="renewed">Plan Renewed</option>
              <option value="details_updated">Details Updated</option>
              <option value="manual_override">Manual Override</option>
              <option value="cabin_created">Cabin Created</option>
              <option value="cabins_bulk_created">Bulk Cabins Created</option>
              <option value="cabin_deleted">Cabin Deleted</option>
            </select>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="p-10 text-center text-gray-500 text-sm">
              No activity logs found for the selected criteria.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-gray-50 text-gray-600 text-xs uppercase">
                  <tr>
                    <th className="px-5 py-3">Date & Time</th>
                    <th className="px-5 py-3">Cabin</th>
                    <th className="px-5 py-3">Action</th>
                    <th className="px-5 py-3">Details</th>
                    <th className="px-5 py-3">Performed By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredLogs.map((log) => (
                    <tr key={log._id} className="hover:bg-gray-50">
                      <td className="px-5 py-3.5 text-xs text-gray-600 whitespace-nowrap">
                        {formatDateTime(log.timestamp || log.createdAt)}
                      </td>
                      <td className="px-5 py-3.5 font-bold text-gray-900 whitespace-nowrap">
                        {log.cabinNumber}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-800 border border-blue-100">
                          {log.action.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-gray-700 max-w-md">{log.details}</td>
                      <td className="px-5 py-3.5 text-xs text-gray-600 whitespace-nowrap">
                        {log.performedByName || 'System'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODAL: + ADD SEAT (SINGLE / BULK / SET TOTAL) */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-gradient-to-r from-[#0b4d82] to-blue-900 px-6 py-4 text-white flex items-center justify-between">
              <h3 className="text-lg font-bold">Add Library Cabin Seats</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-white/80 hover:text-white"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddCabinsSubmit} className="p-6 space-y-4">
              {/* Mode selector */}
              <div className="grid grid-cols-3 gap-2 bg-gray-100 p-1 rounded-xl">
                {[
                  { key: 'single', label: 'Single Cabin' },
                  { key: 'set_total', label: 'Set Total' },
                  { key: 'bulk_add', label: 'Add Batch' }
                ].map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => setAddMode(m.key)}
                    className={`py-2 px-2 rounded-lg text-xs font-semibold transition-colors ${
                      addMode === m.key
                        ? 'bg-white text-blue-900 shadow-sm'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {addMode === 'single' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Custom Cabin Label *
                  </label>
                  <input
                    type="text"
                    required
                    value={addForm.cabinNumber}
                    onChange={(e) => setAddForm({ ...addForm, cabinNumber: e.target.value })}
                    placeholder="e.g., C-01, Cabin 1, A-1"
                    className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Duplicate cabin labels are automatically prevented.
                  </p>
                </div>
              )}

              {addMode === 'set_total' && (
                <div className="space-y-3">
                  <div className="p-3 rounded-lg bg-blue-50 border border-blue-100 text-xs text-blue-900">
                    Current total cabins: <strong>{stats.totalCabins}</strong>. Entering a higher number (e.g., 20 or 35) will only add the missing new seats. Lowering the number will never delete existing cabins.
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Target Total Count *
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="500"
                        required
                        value={addForm.targetTotal}
                        onChange={(e) => setAddForm({ ...addForm, targetTotal: e.target.value })}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Label Prefix
                      </label>
                      <input
                        type="text"
                        value={addForm.prefix}
                        onChange={(e) => setAddForm({ ...addForm, prefix: e.target.value })}
                        placeholder="C-"
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {addMode === 'bulk_add' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Cabins to Add *
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="200"
                      required
                      value={addForm.count}
                      onChange={(e) => setAddForm({ ...addForm, count: e.target.value })}
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Label Prefix
                    </label>
                    <input
                      type="text"
                      value={addForm.prefix}
                      onChange={(e) => setAddForm({ ...addForm, prefix: e.target.value })}
                      placeholder="C-"
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Default Shift <span className="text-gray-400 font-normal">(Optional)</span>
                </label>
                <select
                  value={addForm.shift}
                  onChange={(e) => setAddForm({ ...addForm, shift: e.target.value })}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-blue-500 outline-none"
                >
                  {SHIFTS.map((s) => (
                    <option key={s} value={s}>
                      {s === 'All' ? 'All Shifts (Flexible)' : s}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {actionBusy ? 'Saving...' : 'Create Seat(s)'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: BOOK / HOLD / EDIT DETAILS / CABIN META */}
      {bookingModal.open && bookingModal.cabin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden my-8">
            <div className="bg-gradient-to-r from-[#0b4d82] to-blue-900 px-6 py-4 text-white flex items-center justify-between">
              <h3 className="text-lg font-bold">
                {bookingModal.mode === 'cabin_meta'
                  ? `Cabin Settings — ${bookingModal.cabin.cabinNumber}`
                  : bookingModal.mode === 'edit'
                  ? `Edit Student & Dates — ${bookingModal.cabin.cabinNumber}`
                  : bookingModal.mode === 'hold'
                  ? `Put On Hold — ${bookingModal.cabin.cabinNumber}`
                  : `Confirm Booking — ${bookingModal.cabin.cabinNumber}`}
              </h3>
              <button
                type="button"
                onClick={() =>
                  setBookingModal({ open: false, mode: 'book', cabin: null, booking: null })
                }
                className="text-white/80 hover:text-white"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleBookingModalSubmit} className="p-6 space-y-4">
              {bookingModal.mode === 'cabin_meta' ? (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Cabin Label *
                    </label>
                    <input
                      type="text"
                      required
                      value={bookingForm.cabinNumber}
                      onChange={(e) =>
                        setBookingForm({ ...bookingForm, cabinNumber: e.target.value })
                      }
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Assigned Shift
                    </label>
                    <select
                      value={bookingForm.cabinShift}
                      onChange={(e) =>
                        setBookingForm({ ...bookingForm, cabinShift: e.target.value })
                      }
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
                    >
                      {SHIFTS.map((s) => (
                        <option key={s} value={s}>
                          {s === 'All' ? 'All Shifts (Flexible)' : s}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Student Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={bookingForm.studentName}
                      onChange={(e) =>
                        setBookingForm({ ...bookingForm, studentName: e.target.value })
                      }
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Mobile Number *
                      </label>
                      <input
                        type="tel"
                        required
                        maxLength={10}
                        value={bookingForm.mobileNumber}
                        onChange={(e) =>
                          setBookingForm({
                            ...bookingForm,
                            mobileNumber: e.target.value.replace(/\D/g, '').slice(0, 10)
                          })
                        }
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Monthly Plan *
                      </label>
                      <select
                        value={bookingForm.planLabel}
                        onChange={(e) =>
                          setBookingForm({ ...bookingForm, planLabel: e.target.value })
                        }
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
                      >
                        {plans.map((p) => (
                          <option key={p.label} value={p.label}>
                            {p.label} — ₹{p.monthlyFee}/mo
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Joining Date *
                      </label>
                      <input
                        type="date"
                        required
                        value={bookingForm.joiningDate}
                        onChange={(e) => {
                          const newJoin = e.target.value;
                          setBookingForm((prev) => ({
                            ...prev,
                            joiningDate: newJoin,
                            nextRenewalDate:
                              bookingModal.mode === 'book'
                                ? addOneMonthString(newJoin)
                                : prev.nextRenewalDate
                          }));
                        }}
                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm"
                      />
                    </div>

                    {bookingModal.mode !== 'hold' && (
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          Next Renewal Date *
                        </label>
                        <input
                          type="date"
                          required
                          value={bookingForm.nextRenewalDate}
                          onChange={(e) =>
                            setBookingForm({ ...bookingForm, nextRenewalDate: e.target.value })
                          }
                          className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm"
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Preferred Shift
                    </label>
                    <select
                      value={bookingForm.preferredShift}
                      onChange={(e) =>
                        setBookingForm({ ...bookingForm, preferredShift: e.target.value })
                      }
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
                    >
                      {SHIFTS.map((s) => (
                        <option key={s} value={s}>
                          {s === 'All' ? 'All / Flexible' : s}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Admin Notes
                    </label>
                    <textarea
                      rows={2}
                      value={bookingForm.notes}
                      onChange={(e) => setBookingForm({ ...bookingForm, notes: e.target.value })}
                      placeholder="Optional payment or seating remarks..."
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg text-sm"
                    />
                  </div>
                </>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() =>
                    setBookingModal({ open: false, mode: 'book', cabin: null, booking: null })
                  }
                  className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {actionBusy ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: RENEWAL MANAGEMENT & HISTORY */}
      {renewalModal.open && renewalModal.booking && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden my-8">
            <div className="bg-gradient-to-r from-[#0b4d82] to-blue-900 px-6 py-4 text-white flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold">
                  Renew Cabin {renewalModal.cabin?.cabinNumber}
                </h3>
                <p className="text-xs text-blue-200">
                  {renewalModal.booking.studentName} • {renewalModal.booking.mobileNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRenewalModal({ open: false, cabin: null, booking: null })}
                className="text-white/80 hover:text-white"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleRenewalSubmit} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Monthly Plan
                  </label>
                  <select
                    value={renewalForm.planLabel}
                    onChange={(e) => {
                      const chosen = plans.find((p) => p.label === e.target.value);
                      setRenewalForm((prev) => ({
                        ...prev,
                        planLabel: e.target.value,
                        amountPaid: chosen ? String(chosen.monthlyFee) : prev.amountPaid
                      }));
                    }}
                    className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
                  >
                    {plans.map((p) => (
                      <option key={p.label} value={p.label}>
                        {p.label} — ₹{p.monthlyFee}/mo
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Amount Received (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={renewalForm.amountPaid}
                    onChange={(e) =>
                      setRenewalForm({ ...renewalForm, amountPaid: e.target.value })
                    }
                    className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    New Renewal Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={renewalForm.newRenewalDate}
                    onChange={(e) =>
                      setRenewalForm({ ...renewalForm, newRenewalDate: e.target.value })
                    }
                    className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={renewalForm.paymentMethod}
                    onChange={(e) =>
                      setRenewalForm({ ...renewalForm, paymentMethod: e.target.value })
                    }
                    className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
                  >
                    <option value="Cash / Offline">Cash / Offline</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={renewalForm.remarks}
                  onChange={(e) => setRenewalForm({ ...renewalForm, remarks: e.target.value })}
                  placeholder="Optional receipt or payment note"
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm"
                />
              </div>

              {/* Previous Renewal Records */}
              {Array.isArray(renewalModal.booking.renewalHistory) &&
                renewalModal.booking.renewalHistory.length > 0 && (
                  <div className="pt-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
                      Previous Renewal Records
                    </h4>
                    <div className="max-h-36 overflow-y-auto border border-gray-200 rounded-lg divide-y divide-gray-100 text-xs">
                      {renewalModal.booking.renewalHistory.map((rec) => (
                        <div key={rec._id} className="p-2.5 flex justify-between items-center">
                          <div>
                            <div className="font-semibold text-gray-800">
                              ₹{rec.amountPaid} ({rec.planLabel}) • {rec.paymentMethod}
                            </div>
                            <div className="text-gray-500">
                              Renewed on {formatDateOnly(rec.renewedAt)}
                            </div>
                          </div>
                          <div className="text-right text-blue-800 font-semibold">
                            Until {formatDateOnly(rec.newRenewalDate)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setRenewalModal({ open: false, cabin: null, booking: null })}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {actionBusy ? 'Recording...' : 'Record Renewal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: RESTORE EXPIRED 24H HOLD */}
      {restoreModal.open && restoreModal.expiredBooking && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-gradient-to-r from-[#0b4d82] to-blue-900 px-6 py-4 text-white flex items-center justify-between">
              <h3 className="text-lg font-bold">Manual Override — Restore Expired Hold</h3>
              <button
                type="button"
                onClick={() =>
                  setRestoreModal({
                    open: false,
                    expiredBooking: null,
                    targetCabinId: '',
                    targetStatus: 'booked'
                  })
                }
                className="text-white/80 hover:text-white"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleRestoreSubmit} className="p-6 space-y-4">
              <div className="p-3 bg-gray-50 rounded-lg border border-gray-200 text-sm">
                <div className="font-bold text-gray-900">
                  {restoreModal.expiredBooking.studentName}
                </div>
                <div className="text-xs text-gray-600">
                  📞 {restoreModal.expiredBooking.mobileNumber} •{' '}
                  {restoreModal.expiredBooking.planLabel} (₹
                  {restoreModal.expiredBooking.monthlyFee}/mo)
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Assign Available Cabin *
                </label>
                <select
                  required
                  value={restoreModal.targetCabinId}
                  onChange={(e) =>
                    setRestoreModal({ ...restoreModal, targetCabinId: e.target.value })
                  }
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
                >
                  {availableCabinsList.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.cabinNumber} ({c.shift || 'All'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Target Status *
                </label>
                <select
                  value={restoreModal.targetStatus}
                  onChange={(e) =>
                    setRestoreModal({ ...restoreModal, targetStatus: e.target.value })
                  }
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm bg-white"
                >
                  <option value="booked">Confirm as Booked</option>
                  <option value="on_hold">Place on Fresh 24h Hold</option>
                </select>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() =>
                    setRestoreModal({
                      open: false,
                      expiredBooking: null,
                      targetCabinId: '',
                      targetStatus: 'booked'
                    })
                  }
                  className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {actionBusy ? 'Restoring...' : 'Confirm Override'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: VIEW COMPLETE STUDENT RECORD */}
      {recordModal.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden my-8">
            <div className="bg-gradient-to-r from-[#0b4d82] to-blue-900 px-6 py-4 text-white flex items-center justify-between">
              <h3 className="text-lg font-bold">Complete Student Booking Record</h3>
              <button
                type="button"
                onClick={() => setRecordModal({ open: false, loading: false, booking: null })}
                className="text-white/80 hover:text-white"
              >
                ✕
              </button>
            </div>
            <div className="p-6">
              {recordModal.loading || !recordModal.booking ? (
                <div className="py-8 text-center text-sm text-gray-600">Loading record...</div>
              ) : (
                <div className="space-y-5 text-sm">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-gray-50 p-4 rounded-xl border border-gray-200">
                    <div>
                      <span className="text-xs text-gray-500 block">Student Name</span>
                      <span className="font-bold text-gray-900">{recordModal.booking.studentName}</span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 block">Mobile Number</span>
                      <span className="font-bold text-gray-900">{recordModal.booking.mobileNumber}</span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 block">Cabin Number & Shift</span>
                      <span className="font-semibold text-gray-900">
                        {recordModal.booking.cabinNumber} ({recordModal.booking.preferredShift || 'All'})
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 block">Fee Plan & Monthly Fee</span>
                      <span className="font-semibold text-gray-900">
                        {recordModal.booking.planLabel} — ₹{recordModal.booking.monthlyFee}/month
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 block">Joining Date</span>
                      <span className="font-medium text-gray-900">
                        {formatDateOnly(recordModal.booking.joiningDate)}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 block">Booking Status</span>
                      <span className="font-bold capitalize text-blue-900">
                        {recordModal.booking.status.replace('_', ' ')}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 block">Created / Hold Time</span>
                      <span className="text-gray-800">
                        {formatDateTime(recordModal.booking.holdCreatedAt || recordModal.booking.createdAt)}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 block">Confirmed On</span>
                      <span className="text-gray-800">
                        {formatDateTime(recordModal.booking.confirmedAt)}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 block">Next Renewal Date</span>
                      <span className="font-semibold text-gray-900">
                        {formatDateOnly(recordModal.booking.nextRenewalDate)}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-500 block">Notes</span>
                      <span className="text-gray-700">{recordModal.booking.notes || '—'}</span>
                    </div>
                  </div>

                  {Array.isArray(recordModal.booking.renewalHistory) &&
                    recordModal.booking.renewalHistory.length > 0 && (
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
                          Renewal History
                        </h4>
                        <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-40 overflow-y-auto text-xs">
                          {recordModal.booking.renewalHistory.map((r) => (
                            <div key={r._id} className="p-2.5 flex justify-between">
                              <span>
                                ₹{r.amountPaid} ({r.planLabel}) • {r.paymentMethod}
                              </span>
                              <span className="font-semibold text-blue-800">
                                Until {formatDateOnly(r.newRenewalDate)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  {Array.isArray(recordModal.booking.activityHistory) &&
                    recordModal.booking.activityHistory.length > 0 && (
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
                          Activity History
                        </h4>
                        <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-40 overflow-y-auto text-xs">
                          {recordModal.booking.activityHistory.map((log) => (
                            <div key={log._id} className="p-2.5">
                              <div className="font-semibold text-gray-800">
                                {log.action.replace(/_/g, ' ')} • {formatDateTime(log.timestamp)}
                              </div>
                              <div className="text-gray-600">{log.details}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setRecordModal({ open: false, loading: false, booking: null })}
                      className="px-5 py-2 rounded-lg bg-gray-900 text-white text-sm font-medium"
                    >
                      Close
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: PARTICULAR CABIN HOLD CONFIRMATION (FROM NOTIFICATION) */}
      {holdReviewModal.open && holdReviewModal.cabin && holdReviewModal.cabin.currentBooking && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden my-8">
            <div className="bg-gradient-to-r from-[#0b4d82] to-blue-900 px-6 py-4 text-white flex items-center justify-between">
              <div>
                <p className="text-xs uppercase tracking-wider text-amber-200 font-semibold">
                  Pending 24-Hour Hold Request
                </p>
                <h3 className="text-xl font-bold mt-0.5">
                  Confirm Cabin {holdReviewModal.cabin.cabinNumber}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setHoldReviewModal({ open: false, cabin: null })}
                className="text-white/80 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4 text-sm">
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between">
                <span className="font-semibold text-amber-900">24h Remaining Time</span>
                <span className="font-mono font-bold text-amber-800">
                  {formatCountdown(
                    holdReviewModal.cabin.holdExpiresAt ||
                      holdReviewModal.cabin.currentBooking.holdExpiresAt,
                    nowMs
                  )}
                </span>
              </div>

              <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 space-y-2.5">
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Student Name:</span>
                  <span className="font-bold text-gray-900">
                    {holdReviewModal.cabin.currentBooking.studentName}
                  </span>
                </div>
                <div className="flex justify-between items-center gap-2">
                  <span className="text-gray-500">Mobile Number:</span>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-gray-900">
                      {holdReviewModal.cabin.currentBooking.mobileNumber}
                    </span>
                    <a
                      href={`tel:+91${holdReviewModal.cabin.currentBooking.mobileNumber}`}
                      className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-xs font-semibold hover:bg-blue-200"
                    >
                      Call
                    </a>
                    <a
                      href={`https://wa.me/91${holdReviewModal.cabin.currentBooking.mobileNumber}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-xs font-semibold hover:bg-emerald-200"
                    >
                      WhatsApp
                    </a>
                  </div>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Selected Monthly Plan:</span>
                  <span className="font-semibold text-gray-900">
                    {holdReviewModal.cabin.currentBooking.planLabel} — ₹
                    {holdReviewModal.cabin.currentBooking.monthlyFee}/month
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Preferred Joining Date:</span>
                  <span className="font-medium text-gray-900">
                    {formatDateOnly(holdReviewModal.cabin.currentBooking.joiningDate)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Hold Requested At:</span>
                  <span className="text-gray-700">
                    {formatDateTime(
                      holdReviewModal.cabin.holdCreatedAt ||
                        holdReviewModal.cabin.currentBooking.holdCreatedAt
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Shift:</span>
                  <span className="text-gray-800">
                    {holdReviewModal.cabin.currentBooking.preferredShift ||
                      holdReviewModal.cabin.shift ||
                      'All'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    const targetCabin = holdReviewModal.cabin;
                    setHoldReviewModal({ open: false, cabin: null });
                    openBookingModal('edit', targetCabin);
                  }}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 font-medium hover:bg-gray-50"
                >
                  Edit Details
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetCabin = holdReviewModal.cabin;
                    setHoldReviewModal({ open: false, cabin: null });
                    handleReleaseCabin(targetCabin);
                  }}
                  className="px-4 py-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 font-semibold"
                >
                  Release / Cancel
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={async () => {
                    const targetCabin = holdReviewModal.cabin;
                    setActionBusy(true);
                    try {
                      const res = await cabinAPI.updateCabinStatus(targetCabin._id, {
                        action: 'confirm'
                      });
                      if (res.data?.success) {
                        showMessage('success', res.data.message);
                        setHoldReviewModal({ open: false, cabin: null });
                        await fetchDashboard(true);
                      }
                    } catch (err) {
                      showMessage(
                        'error',
                        err.response?.data?.message || 'Failed to confirm booking.'
                      );
                    } finally {
                      setActionBusy(false);
                    }
                  }}
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-60"
                >
                  {actionBusy ? 'Confirming...' : '✓ Confirm Booking'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* REUSABLE CONFIRMATION DIALOG */}
      {confirmDialog.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          role="alertdialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden p-6 space-y-4">
            <h3 className="text-lg font-bold text-gray-900">{confirmDialog.title}</h3>
            <p className="text-sm text-gray-700 leading-relaxed">{confirmDialog.message}</p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() =>
                  setConfirmDialog((prev) => ({ ...prev, open: false, onConfirm: null }))
                }
                className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 text-sm font-medium hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={executeConfirmDialog}
                className={`px-5 py-2 rounded-lg text-white text-sm font-semibold disabled:opacity-60 ${
                  confirmDialog.confirmTone === 'red'
                    ? 'bg-red-600 hover:bg-red-700'
                    : confirmDialog.confirmTone === 'emerald'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {actionBusy ? 'Processing...' : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ManageCabins;
