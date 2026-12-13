// backend/constants/cabinPlans.js

const CABIN_PLANS = [
  { label: '3 Hours', hours: 3, monthlyFee: 250 },
  { label: '4 Hours', hours: 4, monthlyFee: 300 },
  { label: '6 Hours', hours: 6, monthlyFee: 500 },
  { label: '8 Hours', hours: 8, monthlyFee: 600 },
  { label: '10 Hours', hours: 10, monthlyFee: 700 },
  { label: '12 Hours', hours: 12, monthlyFee: 800 }
];

const CABIN_PLAN_MAP = CABIN_PLANS.reduce((acc, plan) => {
  acc[plan.label] = plan;
  return acc;
}, {});

const SHIFT_OPTIONS = ['All', 'Morning', 'Day', 'Evening', 'Full Shift'];

const HOLD_DURATION_HOURS = 24;
const HOLD_DURATION_MS = HOLD_DURATION_HOURS * 60 * 60 * 1000;
const RENEWAL_DUE_SOON_DAYS = 5;

const LIBRARY_CONTACT = {
  name: 'Sharma Institute – Library',
  address: '1st Floor, Above Sharma Institute, Ramanagar, Ramgarh.',
  phones: ['8226871265', '9934522519', '8092527281'],
  mapsUrl:
    'https://www.google.com/maps/place/SHARMA+INSTITUTE/@23.677597,85.5103761,17z/data=!3m1!4b1!4m6!3m5!1s0x39f4f35dad3554bf:0x59bfae1bf6b7d040!8m2!3d23.677597!4d85.512951!16s%2Fg%2F11f53h7_lc'
};

const normalizeCabinLabel = (label) => {
  if (typeof label !== 'string') return '';
  return label.trim().replace(/\s+/g, ' ').toUpperCase();
};

const addOneMonth = (dateInput) => {
  const base = new Date(dateInput);
  if (Number.isNaN(base.getTime())) return null;

  const year = base.getUTCFullYear();
  const month = base.getUTCMonth();
  const day = base.getUTCDate();

  const targetMonthIndex = month + 1;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = targetMonthIndex % 12;

  const daysInTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);

  return new Date(Date.UTC(targetYear, normalizedMonth, clampedDay, 0, 0, 0, 0));
};

const naturalCabinCompare = (a, b) => {
  const labelA = a?.cabinNumber || '';
  const labelB = b?.cabinNumber || '';
  return labelA.localeCompare(labelB, undefined, { numeric: true, sensitivity: 'base' });
};

const getRenewalMeta = (nextRenewalDate, reminderDays = RENEWAL_DUE_SOON_DAYS) => {
  if (!nextRenewalDate) {
    return { renewalStatus: 'unknown', daysRemaining: null };
  }

  const parsedWindow = Number(reminderDays);
  const windowDays = Number.isFinite(parsedWindow) && parsedWindow >= 0 ? parsedWindow : RENEWAL_DUE_SOON_DAYS;

  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const renewal = new Date(nextRenewalDate);
  const renewalUtc = Date.UTC(renewal.getUTCFullYear(), renewal.getUTCMonth(), renewal.getUTCDate());

  const diffDays = Math.ceil((renewalUtc - todayUtc) / (24 * 60 * 60 * 1000));

  if (diffDays < 0) {
    return { renewalStatus: 'expired', daysRemaining: diffDays };
  }
  if (diffDays <= windowDays) {
    return { renewalStatus: 'due_soon', daysRemaining: diffDays };
  }
  return { renewalStatus: 'active', daysRemaining: diffDays };
};

module.exports = {
  CABIN_PLANS,
  CABIN_PLAN_MAP,
  SHIFT_OPTIONS,
  HOLD_DURATION_HOURS,
  HOLD_DURATION_MS,
  RENEWAL_DUE_SOON_DAYS,
  LIBRARY_CONTACT,
  normalizeCabinLabel,
  addOneMonth,
  naturalCabinCompare,
  getRenewalMeta
};
