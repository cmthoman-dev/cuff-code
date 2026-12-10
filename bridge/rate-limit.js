'use strict';
// The plan's usage as the Claude CLI reports it with a model request: a rate_limit_event line in its
// stream output. A chat the bridge runs gives these as it works, so the rings' figures follow the chat
// without a request of their own.

const percent = (share) => Math.max(0, Math.min(100, Math.round(share * 100)));

// The figures in one line of stream output: { weekly, resets, at, fiveHour, fiveResets }, or null when
// the line is not such an event or names no weekly figure.
function usageOfLine(line, now = Date.now()) {
  if (!line.includes('rate_limit_event')) return null;
  let info;
  try { info = JSON.parse(line).rate_limit_info; } catch { return null; }
  if (!info) return null;
  const week = (info.unifiedWindows && info.unifiedWindows.seven_day) || (info.rateLimitType === 'seven_day' ? info : null);
  if (!week || typeof week.utilization !== 'number') return null;
  const five = info.unifiedWindows && info.unifiedWindows.five_hour;
  const hasFive = !!five && typeof five.utilization === 'number';
  return {
    weekly: percent(week.utilization), resets: (week.resetsAt || 0) * 1000, at: now,
    fiveHour: hasFive ? percent(five.utilization) : -1, fiveResets: hasFive ? (five.resetsAt || 0) * 1000 : 0,
  };
}

module.exports = { usageOfLine };
