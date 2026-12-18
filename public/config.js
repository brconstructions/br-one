// BR One - settings you may want to change.
export const APP_NAME = "BR One";
export const APP_VERSION = "1.8.5";          // bump this for each new release, then upload to GitHub (see UPDATING.txt)
export const BUILD_DATE = "2026-12-17";
export const COMPANY_NAME = "BR Construction";
export const QUOTE_PREFIX = "Q-";
export const INVOICE_PREFIX = "INV-";
// People log in with a username OR a full address. A plain username "staff" means "staff@" + this domain.
// The domain does not need to be real: no email is ever sent (only the Admin resets passwords).
export const LOGIN_DOMAIN = "brsite.app";

// ADMIN has absolute authority: full access, the only one who edits role permissions, manages every account.
export const ADMIN_ROLE = "Admin";
// Owner and Partner come next. What they can do is set by the Admin in "Roles & permissions".
export const EDITABLE_ROLES = ["Owner", "Partner", "Office", "Supervisor", "Worker"];
export const ALL_ROLES = [ADMIN_ROLE, ...EDITABLE_ROLES];
// Anyone allowed to manage staff (other than the Admin) may only create / change these roles.
export const LOWER_ROLES = ["Office", "Supervisor", "Worker"];
// People who work on sites: they check in/out and have their own attendance record.
export const FIELD_ROLES = ["Supervisor", "Worker"];

export const LEVELS = [[0, "No access"], [1, "View only"], [2, "Add & edit"], [3, "Full (can delete)"]];

// [key, label]. The same keys are used in firestore.rules.
export const MODULES = [
  ["timesheets", "Attendance"],
  ["issues", "Customer issues"],
  ["customers", "Customers & enquiries"],
  ["quotes", "Quotes"],
  ["invoices", "Invoices & payments"],
  ["expenses", "Expenses"],
  ["sites", "Projects"],
  ["feedback", "Customer feedback"],
  ["announcements", "Announcements"],
  ["users", "Staff accounts & passwords"],
  ["updates", "Software updates"],
  ["company", "Company details"],
  ["activity", "Activity log"],
  ["calls", "Call staff to the cabin"],
];

export const DEFAULT_PERMS = {
  Owner:      { timesheets: 1, issues: 3, customers: 3, quotes: 3, invoices: 3, expenses: 3, sites: 3, feedback: 3, announcements: 3, users: 2, updates: 0, company: 2, activity: 1, calls: 2, timesheets_own: false },
  Partner:    { timesheets: 1, issues: 3, customers: 3, quotes: 3, invoices: 3, expenses: 3, sites: 3, feedback: 3, announcements: 3, users: 2, updates: 0, company: 2, activity: 1, calls: 2, timesheets_own: false },
  Office:     { timesheets: 1, issues: 3, customers: 3, quotes: 3, invoices: 3, expenses: 2, sites: 2, feedback: 1, announcements: 1, users: 0, updates: 0, company: 0, activity: 0, calls: 0, timesheets_own: false },
  Supervisor: { timesheets: 2, issues: 2, customers: 0, quotes: 0, invoices: 0, expenses: 2, sites: 1, feedback: 0, announcements: 1, users: 0, updates: 0, company: 0, activity: 0, calls: 0, timesheets_own: false },
  Worker:     { timesheets: 2, issues: 0, customers: 0, quotes: 0, invoices: 0, expenses: 0, sites: 0, feedback: 0, announcements: 1, users: 0, updates: 0, company: 0, activity: 0, calls: 0, timesheets_own: true },
};
