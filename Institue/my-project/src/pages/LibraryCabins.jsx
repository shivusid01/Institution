// src/pages/LibraryCabins.jsx
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { cabinAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  getTrackedHolds,
  saveTrackedHold,
  syncTrackedHoldStatuses,
  dismissTrackedHold,
  HOLDS_UPDATED_EVENT
} from '../utils/cabinHoldStorage';

const DEFAULT_PLANS = [
  { label: '3 Hours', hours: 3, monthlyFee: 250 },
  { label: '4 Hours', hours: 4, monthlyFee: 300 },
  { label: '6 Hours', hours: 6, monthlyFee: 500 },
  { label: '8 Hours', hours: 8, monthlyFee: 600 },
  { label: '10 Hours', hours: 10, monthlyFee: 700 },
  { label: '12 Hours', hours: 12, monthlyFee: 800 }
];

const SHIFTS = ['All', 'Morning', 'Day', 'Evening', 'Full Shift'];

const CONTACT_INFO = {
  name: 'Sharma Institute – Library',
  address: '1st Floor, Above Sharma Institute, Ramanagar, Ramgarh.',
  phones: ['8226871265', '9934522519', '8092527281'],
  mapsUrl:
    'https://www.google.com/maps/place/SHARMA+INSTITUTE/@23.677597,85.5103761,17z/data=!3m1!4b1!4m6!3m5!1s0x39f4f35dad3554bf:0x59bfae1bf6b7d040!8m2!3d23.677597!4d85.512951!16s%2Fg%2F11f53h7_lc'
};

const getTodayDateString = () => {
  const now = new Date();
  const offsetMs = 5.5 * 60 * 60 * 1000;
  return new Date(now.getTime() + offsetMs).toISOString().split('T')[0];
};

const formatDateTime = (isoString) => {
  if (!isoString) return '';
  try {
    return new Date(isoString).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return isoString;
  }
};

const formatDateOnly = (isoString) => {
  if (!isoString) return '';
  try {
    return new Date(isoString).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  } catch {
    return isoString;
  }
};

const buildWhatsAppLink = (phone, message) => {
  const cleanPhone = phone.replace(/\D/g, '');
  const fullNumber = cleanPhone.startsWith('91') ? cleanPhone : `91${cleanPhone}`;
  return `https://wa.me/${fullNumber}?text=${encodeURIComponent(message)}`;
};

const LibraryCabins = () => {
  const { user, isAuthenticated } = useAuth();
  const isLoggedStudent = isAuthenticated && user?.role === 'student';

  const [cabins, setCabins] = useState([]);
  const [summary, setSummary] = useState({
    totalCabins: 0,
    availableCabins: 0,
    onHoldCabins: 0,
    bookedCabins: 0
  });
  const [plans, setPlans] = useState(DEFAULT_PLANS);
  const [selectedShift, setSelectedShift] = useState('All');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  // Modal state
  const [selectedCabin, setSelectedCabin] = useState(null);
  const [formData, setFormData] = useState({
    studentName: '',
    mobileNumber: '',
    planLabel: '3 Hours',
    joiningDate: getTodayDateString(),
    preferredShift: 'All'
  });
  const [formErrors, setFormErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [trackedHolds, setTrackedHolds] = useState([]);
  const [dismissedIds, setDismissedIds] = useState([]);

  const refreshTrackedHolds = useCallback(async () => {
    if (!isLoggedStudent) {
      setTrackedHolds([]);
      return;
    }

    try {
      const [stuRes, localHolds] = await Promise.all([
        cabinAPI.getStudentBookings(),
        Promise.resolve(getTrackedHolds())
      ]);

      const serverList = stuRes.data?.success ? stuRes.data.bookings || [] : [];
      let syncedLocal = [];

      if (localHolds.length > 0) {
        const res = await cabinAPI.checkTrackedHolds(
          localHolds.map((h) => ({ bookingId: h.bookingId, trackingToken: h.trackingToken }))
        );
        syncedLocal = res.data?.success ? syncTrackedHoldStatuses(res.data.bookings || []) : localHolds;
      }

      const byId = new Map();
      for (const b of serverList) {
        byId.set(String(b._id), { ...b, bookingId: b._id });
      }
      for (const l of syncedLocal) {
        if (!byId.has(String(l.bookingId))) {
          byId.set(String(l.bookingId), l);
        }
      }

      setTrackedHolds(Array.from(byId.values()));
    } catch {
      setTrackedHolds([]);
    }
  }, [isLoggedStudent]);

  const fetchCabins = useCallback(async (isSilent = false) => {
    try {
      if (isSilent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');

      const response = await cabinAPI.getPublicCabins();
      if (response.data?.success) {
        setCabins(response.data.cabins || []);
        setSummary(
          response.data.summary || {
            totalCabins: 0,
            availableCabins: 0,
            onHoldCabins: 0,
            bookedCabins: 0
          }
        );
        if (Array.isArray(response.data.plans) && response.data.plans.length > 0) {
          setPlans(response.data.plans);
        }
      }
    } catch (err) {
      console.error('Error loading library cabins:', err);
      setError('Unable to load cabin availability right now. Please try again in a moment.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchCabins(false);
    refreshTrackedHolds();
    const interval = setInterval(() => {
      fetchCabins(true);
      refreshTrackedHolds();
    }, 15000);
    const onHoldsChange = () => refreshTrackedHolds();
    window.addEventListener(HOLDS_UPDATED_EVENT, onHoldsChange);
    return () => {
      clearInterval(interval);
      window.removeEventListener(HOLDS_UPDATED_EVENT, onHoldsChange);
    };
  }, [fetchCabins, refreshTrackedHolds]);

  const displayedCabins = useMemo(() => {
    if (selectedShift === 'All') return cabins;
    return cabins.filter(
      (cabin) =>
        cabin.status === 'available' &&
        (cabin.shift === 'All' || !cabin.shift || cabin.shift === selectedShift)
    );
  }, [cabins, selectedShift]);

  const selectedPlanDetails = useMemo(
    () => plans.find((p) => p.label === formData.planLabel) || plans[0],
    [plans, formData.planLabel]
  );

  const openBookingModal = (cabin) => {
    if (cabin.status !== 'available') return;
    setSelectedCabin(cabin);
    setConfirmation(null);
    setSubmitError('');
    setFormErrors({});
    setFormData({
      studentName: '',
      mobileNumber: '',
      planLabel: '3 Hours',
      joiningDate: getTodayDateString(),
      preferredShift:
        selectedShift !== 'All'
          ? selectedShift
          : cabin.shift && cabin.shift !== 'All'
          ? cabin.shift
          : 'All'
    });
  };

  const closeModal = () => {
    setSelectedCabin(null);
    setConfirmation(null);
    setSubmitError('');
    setFormErrors({});
  };

  const validateForm = () => {
    const errs = {};
    const name = formData.studentName.trim();
    const mobile = formData.mobileNumber.replace(/\D/g, '');
    const today = getTodayDateString();

    if (!name || name.length < 2) {
      errs.studentName = 'Please enter your full name (at least 2 characters).';
    }
    if (!/^\d{10}$/.test(mobile)) {
      errs.mobileNumber = 'Please enter a valid 10-digit mobile number.';
    }
    if (!formData.planLabel) {
      errs.planLabel = 'Please select a monthly plan.';
    }
    if (!formData.joiningDate) {
      errs.joiningDate = 'Please select your preferred joining date.';
    } else if (formData.joiningDate < today) {
      errs.joiningDate = 'Joining date cannot be in the past.';
    }

    return errs;
  };

  const handleFieldChange = (e) => {
    let { name, value } = e.target;
    if (name === 'mobileNumber') {
      value = value.replace(/\D/g, '').slice(0, 10);
    }
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (formErrors[name]) {
      setFormErrors((prev) => ({ ...prev, [name]: '' }));
    }
    if (submitError) setSubmitError('');
  };

  const handleSubmitHold = async (e) => {
    e.preventDefault();
    const errs = validateForm();
    if (Object.keys(errs).length > 0) {
      setFormErrors(errs);
      return;
    }

    setSubmitting(true);
    setSubmitError('');

    try {
      const response = await cabinAPI.requestCabinHold(selectedCabin._id, {
        studentName: formData.studentName.trim(),
        mobileNumber: formData.mobileNumber.trim(),
        planLabel: formData.planLabel,
        joiningDate: formData.joiningDate,
        preferredShift: formData.preferredShift
      });

      if (response.data?.success) {
        const conf = response.data.holdConfirmation;
        if (isLoggedStudent) {
          saveTrackedHold({
            bookingId: conf.bookingId,
            trackingToken: conf.trackingToken,
            cabinNumber: conf.cabinNumber,
            studentName: formData.studentName.trim(),
            planLabel: conf.planLabel,
            monthlyFee: conf.monthlyFee,
            joiningDate: conf.joiningDate,
            holdExpiresAt: conf.holdExpiresAt,
            status: 'on_hold',
            lastSeenStatus: 'on_hold'
          });
        }
        setConfirmation({
          ...conf,
          studentName: formData.studentName.trim(),
          mobileNumber: formData.mobileNumber.trim(),
          preferredShift: formData.preferredShift
        });
        await fetchCabins(true);
      }
    } catch (err) {
      const msg =
        err.response?.data?.message ||
        'Could not reserve this cabin right now. Please try again.';
      setSubmitError(msg);
      await fetchCabins(true);
    } finally {
      setSubmitting(false);
    }
  };

  const getStatusCardStyle = (status) => {
    switch (status) {
      case 'available':
        return {
          wrapper:
            'bg-white border-2 border-emerald-400 hover:border-emerald-600 hover:shadow-lg cursor-pointer',
          badge: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
          dot: 'bg-emerald-500',
          label: 'Available',
          cta: 'Click to Hold Seat'
        };
      case 'on_hold':
        return {
          wrapper: 'bg-amber-50/70 border-2 border-amber-300 cursor-not-allowed opacity-95',
          badge: 'bg-amber-100 text-amber-800 border border-amber-200',
          dot: 'bg-amber-500',
          label: 'On Hold',
          cta: '24h Temporary Hold'
        };
      case 'booked':
      default:
        return {
          wrapper: 'bg-red-50/60 border-2 border-red-200 cursor-not-allowed opacity-90',
          badge: 'bg-red-100 text-red-800 border border-red-200',
          dot: 'bg-red-500',
          label: 'Booked',
          cta: 'Occupied'
        };
    }
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center bg-gradient-to-b from-white to-blue-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600 mx-auto mb-4" />
          <p className="text-gray-600 font-medium">Loading library cabin availability...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-white to-blue-50 py-10 px-4 sm:px-6 lg:px-8 fade-in">
      <div className="max-w-7xl mx-auto space-y-10">
        {/* Page Header */}
        <div className="text-center max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-blue-100 text-blue-800 text-sm font-semibold mb-4 border border-blue-200">
            <span>💡</span>
            <span>Starting at ₹250/month • Dedicated Lighting</span>
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold mb-4 bg-gradient-to-r from-blue-600 to-blue-900 bg-clip-text text-transparent">
            Sharma Institute – Library Cabins
          </h1>
          <p className="text-base sm:text-lg text-gray-700">
            Check real-time seat availability, pick your personal study cabin, and place a free 24-hour temporary hold in seconds.
          </p>
        </div>

        {/* A. Cabin Summary Dashboard */}
        <section aria-label="Cabin Summary Dashboard">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
            <div className="bg-white rounded-2xl shadow-md border border-blue-100 p-5 sm:p-6">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-gray-600">Total Cabins</span>
                <span className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center text-lg">
                  🪑
                </span>
              </div>
              <div className="text-3xl font-bold text-gray-900">{summary.totalCabins}</div>
              <p className="text-xs text-gray-500 mt-1">Individual study desks</p>
            </div>

            <div className="bg-white rounded-2xl shadow-md border border-emerald-200 p-5 sm:p-6">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-emerald-700">Available Cabins</span>
                <span className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                  <span className="w-3 h-3 rounded-full bg-emerald-500" />
                </span>
              </div>
              <div className="text-3xl font-bold text-emerald-700">{summary.availableCabins}</div>
              <p className="text-xs text-gray-500 mt-1">Ready for immediate hold</p>
            </div>

            <div className="bg-white rounded-2xl shadow-md border border-amber-200 p-5 sm:p-6">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-amber-700">On Hold</span>
                <span className="w-9 h-9 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
                  <span className="w-3 h-3 rounded-full bg-amber-500" />
                </span>
              </div>
              <div className="text-3xl font-bold text-amber-700">{summary.onHoldCabins}</div>
              <p className="text-xs text-gray-500 mt-1">24-hour pending confirmation</p>
            </div>

            <div className="bg-white rounded-2xl shadow-md border border-red-200 p-5 sm:p-6">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-red-700">Booked Cabins</span>
                <span className="w-9 h-9 rounded-lg bg-red-50 text-red-700 flex items-center justify-center">
                  <span className="w-3 h-3 rounded-full bg-red-500" />
                </span>
              </div>
              <div className="text-3xl font-bold text-red-700">{summary.bookedCabins}</div>
              <p className="text-xs text-gray-500 mt-1">Confirmed monthly members</p>
            </div>
          </div>
        </section>

        {/* Live Status Banner ONLY for logged-in Student's Cabin Requests */}
        {isLoggedStudent &&
          trackedHolds.filter((h) => !h.dismissed && !dismissedIds.includes(String(h.bookingId))).length > 0 && (
          <section aria-label="Your Cabin Booking Status" className="space-y-3">
            {trackedHolds
              .filter((h) => !h.dismissed && !dismissedIds.includes(String(h.bookingId)))
              .map((hold) => {
                const st = hold.status || hold.lastSeenStatus || 'on_hold';
                const isBooked = st === 'booked';
                const isOnHold = st === 'on_hold';

                return (
                  <div
                    key={hold.bookingId}
                    className={`rounded-2xl border-2 p-4 sm:p-5 shadow-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 ${
                      isBooked
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                        : isOnHold
                        ? 'bg-amber-50 border-amber-300 text-amber-950'
                        : 'bg-red-50 border-red-200 text-red-950'
                    }`}
                  >
                    <div className="flex items-start gap-3.5">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg font-bold flex-shrink-0 ${
                          isBooked
                            ? 'bg-emerald-600 text-white'
                            : isOnHold
                            ? 'bg-amber-500 text-white'
                            : 'bg-red-600 text-white'
                        }`}
                      >
                        {isBooked ? '✓' : isOnHold ? '⏳' : '!'}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold text-base sm:text-lg">
                            {isBooked
                              ? `Booking Confirmed! Cabin ${hold.cabinNumber}`
                              : isOnHold
                              ? `24h Hold Active — Cabin ${hold.cabinNumber}`
                              : `Cabin ${hold.cabinNumber} — Hold ${
                                  st === 'expired'
                                    ? 'Expired'
                                    : st === 'cancelled'
                                    ? 'Cancelled'
                                    : 'Released'
                                }`}
                          </h3>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase ${
                              isBooked
                                ? 'bg-emerald-200 text-emerald-900'
                                : isOnHold
                                ? 'bg-amber-200 text-amber-900'
                                : 'bg-red-200 text-red-900'
                            }`}
                          >
                            {isBooked ? 'Confirmed' : st.replace('_', ' ')}
                          </span>
                        </div>
                        <p className="text-sm mt-1">
                          {isBooked ? (
                            <>
                              Your seat is confirmed for <strong>{hold.planLabel}</strong> (₹
                              {hold.monthlyFee}/month). Joining:{' '}
                              <strong>{formatDateOnly(hold.joiningDate)}</strong>
                              {hold.nextRenewalDate && (
                                <>
                                  {' '}
                                  • Next Renewal:{' '}
                                  <strong>{formatDateOnly(hold.nextRenewalDate)}</strong>
                                </>
                              )}
                            </>
                          ) : isOnHold ? (
                            <>
                              Plan: <strong>{hold.planLabel}</strong> (₹{hold.monthlyFee}/mo). Call
                              admin before <strong>{formatDateTime(hold.holdExpiresAt)}</strong> to
                              confirm your seat.
                            </>
                          ) : (
                            'This cabin hold is no longer active. You can select another available cabin below.'
                          )}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setDismissedIds((prev) => [...prev, String(hold.bookingId)]);
                        dismissTrackedHold(hold.bookingId);
                      }}
                      className="self-end sm:self-center px-3 py-1.5 rounded-lg bg-white/80 hover:bg-white text-xs font-semibold text-gray-700 border border-gray-200"
                    >
                      Dismiss
                    </button>
                  </div>
                );
              })}
          </section>
        )}

        {/* B. Library Information & Monthly Pricing */}
        <section className="bg-white rounded-2xl shadow-lg border border-gray-100 overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Info Column */}
            <div className="lg:col-span-5 bg-gradient-to-br from-[#0b4d82] to-blue-900 text-white p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <span className="inline-block px-3 py-1 rounded-full bg-white/15 text-blue-100 text-xs font-semibold uppercase tracking-wider mb-4">
                  Study Environment
                </span>
                <h2 className="text-2xl sm:text-3xl font-bold mb-3">
                  Personal Library Cabins with Dedicated Lighting
                </h2>
                <p className="text-blue-100 text-sm sm:text-base leading-relaxed mb-6">
                  Designed for serious academic and competitive exam preparation with zero distractions and comfortable individual seating.
                </p>

                <div className="bg-white/10 border border-white/20 rounded-xl p-4 mb-6">
                  <p className="text-xs uppercase tracking-wider text-blue-200 font-semibold">
                    Starting Monthly Plan
                  </p>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-3xl font-extrabold text-white">₹250/month</span>
                    <span className="text-sm text-blue-100">for 3 Hours daily</span>
                  </div>
                </div>

                <ul className="space-y-2.5 text-sm text-blue-50">
                  <li className="flex items-center gap-2.5">
                    <span className="text-emerald-300 font-bold">✓</span>
                    <span>Dedicated individual study light on every cabin</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <span className="text-emerald-300 font-bold">✓</span>
                    <span>Quiet, disciplined study atmosphere</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <span className="text-emerald-300 font-bold">✓</span>
                    <span>Flexible daily hour plans from 3 to 12 hours</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <span className="text-emerald-300 font-bold">✓</span>
                    <span>24-hour instant online hold before confirmation</span>
                  </li>
                </ul>
              </div>
            </div>

            {/* Monthly Pricing Table */}
            <div className="lg:col-span-7 p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div>
                  <h3 className="text-xl font-bold text-gray-900">Monthly Pricing</h3>
                  <p className="text-sm text-gray-600">
                    Choose the daily study duration that fits your schedule.
                  </p>
                </div>
                <span className="px-3.5 py-1.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-sm font-semibold">
                  Starting at ₹250/month
                </span>
              </div>

              <div className="overflow-x-auto rounded-xl border border-gray-200">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-blue-50 text-blue-900 text-sm">
                      <th className="py-3.5 px-5 font-semibold border-b border-blue-100">Duration</th>
                      <th className="py-3.5 px-5 font-semibold border-b border-blue-100 text-right">
                        Monthly Fee
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-sm sm:text-base">
                    {plans.map((plan) => (
                      <tr
                        key={plan.label}
                        className={`hover:bg-blue-50/40 transition-colors ${
                          plan.monthlyFee === 250 ? 'bg-emerald-50/40' : 'bg-white'
                        }`}
                      >
                        <td className="py-3.5 px-5 font-medium text-gray-900 flex items-center gap-2">
                          <span>{plan.label}</span>
                          {plan.monthlyFee === 250 && (
                            <span className="px-2 py-0.5 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800">
                              Starter
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-5 text-right font-bold text-blue-900">
                          ₹{plan.monthlyFee}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        {/* C & E. Cabin Availability Grid with Shift Filter */}
        <section className="bg-white rounded-2xl shadow-lg border border-gray-100 p-6 sm:p-8">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
            <div>
              <h2 className="text-2xl font-bold text-gray-900">Cabin Availability</h2>
              <p className="text-sm text-gray-600 mt-1">
                Click any <span className="font-semibold text-emerald-700">Available (Green)</span> cabin to submit a 24-hour hold request.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => fetchCabins(true)}
                disabled={refreshing}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 transition-colors disabled:opacity-60"
              >
                {refreshing ? 'Refreshing...' : '↻ Refresh Status'}
              </button>
            </div>
          </div>

          {/* Shift Filter + Status Legend */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-6 mb-6 border-b border-gray-100">
            {/* Shift Filter */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-gray-700 mr-1">Shift Filter:</span>
              {SHIFTS.map((shift) => {
                const isActive = selectedShift === shift;
                return (
                  <button
                    key={shift}
                    type="button"
                    onClick={() => setSelectedShift(shift)}
                    className={`px-3.5 py-1.5 rounded-full text-sm font-medium transition-all ${
                      isActive
                        ? 'bg-gradient-to-r from-blue-600 to-blue-900 text-white shadow-sm'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    {shift}
                  </button>
                );
              })}
            </div>

            {/* Status Legend */}
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-emerald-500" />
                <span className="text-gray-700 font-medium">Available</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-amber-500" />
                <span className="text-gray-700 font-medium">On Hold</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-red-500" />
                <span className="text-gray-700 font-medium">Booked</span>
              </div>
            </div>
          </div>

          {error && (
            <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm">
              {error}
            </div>
          )}

          {/* Cabin Grid */}
          {displayedCabins.length === 0 ? (
            <div className="text-center py-12 bg-gray-50 rounded-xl border border-dashed border-gray-300">
              <p className="text-lg font-semibold text-gray-800 mb-1">
                {cabins.length === 0
                  ? 'No library cabins have been added yet.'
                  : `No available cabins found for ${selectedShift} shift.`}
              </p>
              <p className="text-sm text-gray-600 mb-4">
                {cabins.length === 0
                  ? 'Please contact the institute office for current seat availability.'
                  : 'Try switching the shift filter back to "All" or contact admin directly.'}
              </p>
              {selectedShift !== 'All' && (
                <button
                  type="button"
                  onClick={() => setSelectedShift('All')}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
                >
                  Show All Cabins
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
              {displayedCabins.map((cabin) => {
                const style = getStatusCardStyle(cabin.status);
                const isAvailable = cabin.status === 'available';

                return (
                  <button
                    key={cabin._id}
                    type="button"
                    disabled={!isAvailable}
                    onClick={() => isAvailable && openBookingModal(cabin)}
                    aria-label={`Cabin ${cabin.cabinNumber} - ${style.label}`}
                    className={`text-left rounded-xl p-4 transition-all duration-200 flex flex-col justify-between min-h-[126px] ${style.wrapper}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-lg font-bold text-gray-900">{cabin.cabinNumber}</span>
                      <span className={`w-2.5 h-2.5 rounded-full mt-1.5 flex-shrink-0 ${style.dot}`} />
                    </div>

                    <div className="my-2">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${style.badge}`}
                      >
                        {style.label}
                      </span>
                      {cabin.shift && cabin.shift !== 'All' && (
                        <div className="text-[11px] text-gray-500 mt-1 font-medium">
                          {cabin.shift} Shift
                        </div>
                      )}
                    </div>

                    <div
                      className={`text-xs font-medium ${
                        isAvailable ? 'text-emerald-700' : 'text-gray-500'
                      }`}
                    >
                      {style.cta}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 6. Contact and Location Details */}
        <section className="bg-white rounded-2xl shadow-lg border border-gray-100 p-6 sm:p-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-6 space-y-4">
              <span className="inline-block px-3 py-1 rounded-full bg-blue-100 text-blue-800 text-xs font-semibold uppercase tracking-wider">
                Visit or Contact Us
              </span>
              <h2 className="text-2xl sm:text-3xl font-bold text-gray-900">
                {CONTACT_INFO.name}
              </h2>
              <p className="text-gray-700 flex items-start gap-2.5 text-base">
                <span className="text-xl leading-none mt-0.5">📍</span>
                <span>
                  <strong className="font-semibold text-gray-900">Address:</strong>{' '}
                  {CONTACT_INFO.address}
                </span>
              </p>
              <p className="text-sm text-gray-600">
                Need help choosing a cabin or confirming your 24-hour hold? Call or message our library desk directly.
              </p>
              <div>
                <a
                  href={CONTACT_INFO.mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-sm font-semibold transition-colors"
                >
                  <span>🗺️</span>
                  <span>Get Directions on Google Maps</span>
                </a>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold uppercase tracking-wider text-blue-900">
                  Contact Numbers
                </h3>
                <div className="space-y-3">
                  {CONTACT_INFO.phones.map((phone) => (
                    <div
                      key={phone}
                      className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-blue-100 shadow-sm"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="text-lg">📞</span>
                        <span className="font-bold text-gray-900 tracking-wide">{phone}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={`tel:+91${phone}`}
                          className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-medium transition-colors"
                        >
                          Call Now
                        </a>
                        <a
                          href={buildWhatsAppLink(
                            phone,
                            'Hello Sharma Institute Library Admin, I would like to inquire about Library Cabins.'
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-medium transition-colors"
                        >
                          WhatsApp
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* D. Cabin Booking / Hold Modal */}
      {selectedCabin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cabin-booking-modal-title"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden my-8">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-[#0b4d82] to-blue-900 px-6 py-5 text-white flex items-center justify-between">
              <div>
                <p className="text-xs uppercase tracking-wider text-blue-200 font-semibold">
                  {confirmation ? 'Hold Request Submitted' : '24-Hour Temporary Seat Hold'}
                </p>
                <h3 id="cabin-booking-modal-title" className="text-xl font-bold mt-0.5">
                  Cabin {selectedCabin.cabinNumber}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close modal"
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white transition-colors"
              >
                ✕
              </button>
            </div>

            {!confirmation ? (
              <form onSubmit={handleSubmitHold} className="p-6 space-y-4">
                {submitError && (
                  <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm">
                    {submitError}
                  </div>
                )}

                {/* Select Cabin Number */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">
                    Select Cabin Number *
                  </label>
                  <select
                    value={selectedCabin._id}
                    onChange={(e) => {
                      const nextCabin = cabins.find((c) => c._id === e.target.value);
                      if (nextCabin && nextCabin.status === 'available') {
                        setSelectedCabin(nextCabin);
                      }
                    }}
                    className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white font-semibold text-gray-900"
                  >
                    {cabins
                      .filter((c) => c.status === 'available')
                      .map((c) => (
                        <option key={c._id} value={c._id}>
                          {c.cabinNumber} {c.shift && c.shift !== 'All' ? `(${c.shift} Shift)` : ''}
                        </option>
                      ))}
                  </select>
                </div>

                {/* Student Full Name */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">
                    Student Full Name *
                  </label>
                  <input
                    type="text"
                    name="studentName"
                    value={formData.studentName}
                    onChange={handleFieldChange}
                    placeholder="Enter your full name"
                    className={`w-full px-4 py-2.5 border rounded-lg focus:ring-2 outline-none ${
                      formErrors.studentName
                        ? 'border-red-500 focus:ring-red-200'
                        : 'border-gray-300 focus:ring-blue-500 focus:border-blue-500'
                    }`}
                  />
                  {formErrors.studentName && (
                    <p className="text-red-600 text-xs mt-1">{formErrors.studentName}</p>
                  )}
                </div>

                {/* Mobile Number */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">
                    Mobile Number *
                  </label>
                  <input
                    type="tel"
                    name="mobileNumber"
                    value={formData.mobileNumber}
                    onChange={handleFieldChange}
                    maxLength={10}
                    placeholder="10-digit mobile number"
                    className={`w-full px-4 py-2.5 border rounded-lg focus:ring-2 outline-none ${
                      formErrors.mobileNumber
                        ? 'border-red-500 focus:ring-red-200'
                        : 'border-gray-300 focus:ring-blue-500 focus:border-blue-500'
                    }`}
                  />
                  {formErrors.mobileNumber && (
                    <p className="text-red-600 text-xs mt-1">{formErrors.mobileNumber}</p>
                  )}
                </div>

                {/* Selected Monthly Plan */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">
                    Selected Monthly Plan *
                  </label>
                  <select
                    name="planLabel"
                    value={formData.planLabel}
                    onChange={handleFieldChange}
                    className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white"
                  >
                    {plans.map((plan) => (
                      <option key={plan.label} value={plan.label}>
                        {plan.label} — ₹{plan.monthlyFee}/month
                      </option>
                    ))}
                  </select>
                  {selectedPlanDetails && (
                    <p className="text-xs text-blue-700 font-medium mt-1">
                      Selected Fee: ₹{selectedPlanDetails.monthlyFee}/month ({selectedPlanDetails.label} daily)
                    </p>
                  )}
                </div>

                {/* Preferred Joining Date & Optional Shift */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1.5">
                      Preferred Joining Date *
                    </label>
                    <input
                      type="date"
                      name="joiningDate"
                      value={formData.joiningDate}
                      min={getTodayDateString()}
                      onChange={handleFieldChange}
                      className={`w-full px-4 py-2.5 border rounded-lg focus:ring-2 outline-none ${
                        formErrors.joiningDate
                          ? 'border-red-500 focus:ring-red-200'
                          : 'border-gray-300 focus:ring-blue-500 focus:border-blue-500'
                      }`}
                    />
                    {formErrors.joiningDate && (
                      <p className="text-red-600 text-xs mt-1">{formErrors.joiningDate}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1.5">
                      Preferred Shift <span className="text-gray-400 font-normal">(Optional)</span>
                    </label>
                    <select
                      name="preferredShift"
                      value={formData.preferredShift}
                      onChange={handleFieldChange}
                      className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white"
                    >
                      {SHIFTS.map((shift) => (
                        <option key={shift} value={shift}>
                          {shift === 'All' ? 'Any / Flexible' : shift}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed">
                  <strong>Note:</strong> Submitting holds Cabin <strong>{selectedCabin.cabinNumber}</strong> for 24 hours. Please call or WhatsApp the admin within 24 hours to confirm your seat.
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-5 py-2.5 rounded-lg border border-gray-300 text-gray-700 font-medium hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-6 py-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-blue-900 text-white font-semibold hover:shadow-md disabled:opacity-60"
                  >
                    {submitting ? 'Submitting Hold...' : 'Submit Hold Request'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="p-6 space-y-5">
                {/* Success Banner */}
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900">
                  <div className="flex items-start gap-3">
                    <span className="text-2xl leading-none">✅</span>
                    <div>
                      <h4 className="font-bold text-base">
                        Your cabin request has been submitted successfully!
                      </h4>
                      <p className="text-sm mt-1">
                        Please make a call to the admin to confirm your seat.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Hold Summary */}
                <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 text-sm space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-gray-600">Cabin Number:</span>
                    <span className="font-bold text-gray-900">{confirmation.cabinNumber}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Selected Plan:</span>
                    <span className="font-semibold text-gray-900">
                      {confirmation.planLabel} (₹{confirmation.monthlyFee}/month)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Joining Date:</span>
                    <span className="font-semibold text-gray-900">
                      {formatDateOnly(confirmation.joiningDate)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Hold Expires At:</span>
                    <span className="font-semibold text-amber-700">
                      {formatDateTime(confirmation.holdExpiresAt)}
                    </span>
                  </div>
                </div>

                {/* Call Now & WhatsApp Buttons */}
                <div>
                  <p className="text-sm font-bold text-gray-900 mb-2.5">Call Now:</p>
                  <div className="space-y-2.5">
                    {CONTACT_INFO.phones.map((phone) => {
                      const waMessage = `Hello Sharma Institute Library Admin, I have submitted a 24-hour hold request for Cabin ${confirmation.cabinNumber}.\nName: ${confirmation.studentName}\nMobile: ${confirmation.mobileNumber}\nPlan: ${confirmation.planLabel} (₹${confirmation.monthlyFee}/month)\nJoining Date: ${formatDateOnly(confirmation.joiningDate)}\nPlease confirm my seat.`;
                      return (
                        <div
                          key={phone}
                          className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-gray-200 bg-white"
                        >
                          <span className="font-bold text-gray-900">{phone}</span>
                          <div className="flex items-center gap-2">
                            <a
                              href={`tel:+91${phone}`}
                              className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                            >
                              📞 Call Now
                            </a>
                            <a
                              href={buildWhatsAppLink(phone, waMessage)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                            >
                              💬 WhatsApp
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Important 24-Hour Expiry Notice */}
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs sm:text-sm leading-relaxed">
                  <strong className="block mb-1">Important Notice:</strong>
                  You must contact the admin within 24 hours to confirm your booking. If you do not contact the admin within 24 hours, your temporary hold will automatically expire and the cabin will become available again.
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-6 py-2.5 rounded-lg bg-gray-900 hover:bg-gray-800 text-white font-medium text-sm"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default LibraryCabins;
