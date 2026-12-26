// Hosts that belong to tools inside an app rather than to its own API.
export const TRACKERS = /(^|\.)(google-analytics|googletagmanager|doubleclick|app-measurement|firebaselogging(-pa)?|crashlytics(reports-pa)?|sentry|segment|mixpanel|amplitude|adjust|appsflyer|branch|clarity|hotjar|yektanet|metrix|adtrace)\.(com|net|io|ir|googleapis\.com|ms|app)$|firebaselogging.*googleapis\.com$|crashlytics.*googleapis\.com$/;
// Self-hosted ones carry the name of the tool in their first part, such as sentry-office.example.com.
const NAMED = /(^|[.-])(sentry|webengage|crashlytics|firebase[a-z]*|safebrowsing|onesignal|clevertap|appcenter)([.-]|$)/, PLATFORM = /(^|\.)(googleapis|gstatic|app-measurement|crashlytics)\.com$/;
export function isService(host) { const name = host.replace(/:\d+$/, ''); return TRACKERS.test(name) || NAMED.test(name) || PLATFORM.test(name); }
