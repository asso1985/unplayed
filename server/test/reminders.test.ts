import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Album, Settings } from '../src/types';

vi.mock('../src/db', () => ({
  getAllAlbums: vi.fn(),
  getSettings: vi.fn(),
  updateRemindersSent: vi.fn(),
}));
vi.mock('../src/push', () => ({
  sendPush: vi.fn(),
  sendDigestPush: vi.fn(),
}));

import * as db from '../src/db';
import * as push from '../src/push';
import {
  DIGEST_THRESHOLD,
  daysSince,
  isSnoozed,
  nextDueReminder,
  reminderMessage,
  runRemindersForUser,
} from '../src/reminders';

const NOW = new Date('2026-12-05T12:00:00Z');
const DAY = 86_400_000;

function daysAgo(n: number): string {
  return new Date(NOW.getTime() - n * DAY).toISOString();
}

function album(overrides: Partial<Album> = {}): Album {
  return {
    id: 'MPREb_test',
    title: 'Test Album',
    artist: 'Test Artist',
    year: '2026',
    thumbnail: '',
    releaseType: 'Album',
    savedAt: daysAgo(0),
    snoozedUntil: null,
    silenced: false,
    remindersSent: [],
    ...overrides,
  };
}

const SETTINGS: Settings = {
  reminderDays: [1, 3, 7, 30],
  allowedTypes: ['Album'],
  notifyHour: 19,
  timezoneOffset: 0,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.mocked(db.getSettings).mockReturnValue(SETTINGS);
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('daysSince', () => {
  it('counts whole days elapsed', () => {
    expect(daysSince(daysAgo(0))).toBe(0);
    expect(daysSince(daysAgo(3))).toBe(3);
  });

  it('rounds partial days down', () => {
    expect(daysSince(new Date(NOW.getTime() - 1.9 * DAY).toISOString())).toBe(1);
  });
});

describe('isSnoozed', () => {
  it('is false when no snooze is set', () => {
    expect(isSnoozed(album())).toBe(false);
  });

  it('is true while the snooze date is in the future', () => {
    expect(isSnoozed(album({ snoozedUntil: new Date(NOW.getTime() + DAY).toISOString() }))).toBe(true);
  });

  it('is false once the snooze date has passed', () => {
    expect(isSnoozed(album({ snoozedUntil: daysAgo(1) }))).toBe(false);
  });
});

describe('nextDueReminder', () => {
  it('returns null before the first threshold', () => {
    expect(nextDueReminder(album({ savedAt: daysAgo(0) }), SETTINGS.reminderDays)).toBeNull();
  });

  it('returns the threshold that has been reached', () => {
    expect(nextDueReminder(album({ savedAt: daysAgo(3), remindersSent: [1] }), SETTINGS.reminderDays)).toBe(3);
  });

  it('skips thresholds already sent', () => {
    expect(nextDueReminder(album({ savedAt: daysAgo(8), remindersSent: [1, 3] }), SETTINGS.reminderDays)).toBe(7);
  });

  it('returns null when every reached threshold was sent', () => {
    expect(nextDueReminder(album({ savedAt: daysAgo(8), remindersSent: [1, 3, 7] }), SETTINGS.reminderDays)).toBeNull();
  });

  it('does not depend on the order of the configured days', () => {
    expect(nextDueReminder(album({ savedAt: daysAgo(3), remindersSent: [1] }), [30, 3, 7, 1])).toBe(3);
  });
});

describe('reminderMessage', () => {
  it('picks the message by threshold', () => {
    expect(reminderMessage(1).title).toBe('🎵 New save!');
    expect(reminderMessage(7).title).toBe('🎶 Still unheard?');
    expect(reminderMessage(30).body).toContain('30 days');
  });
});

describe('runRemindersForUser', () => {
  it('sends nothing when no album is due', async () => {
    vi.mocked(db.getAllAlbums).mockReturnValue([album({ savedAt: daysAgo(0) })]);

    await expect(runRemindersForUser('u1')).resolves.toEqual({ sent: 0, skipped: 1 });
    expect(push.sendPush).not.toHaveBeenCalled();
    expect(push.sendDigestPush).not.toHaveBeenCalled();
  });

  it('skips silenced and snoozed albums', async () => {
    vi.mocked(db.getAllAlbums).mockReturnValue([
      album({ id: 'a', savedAt: daysAgo(2), silenced: true }),
      album({ id: 'b', savedAt: daysAgo(2), snoozedUntil: new Date(NOW.getTime() + DAY).toISOString() }),
    ]);

    await expect(runRemindersForUser('u1')).resolves.toEqual({ sent: 0, skipped: 2 });
    expect(push.sendPush).not.toHaveBeenCalled();
  });

  it('sends one push per album and records the threshold', async () => {
    vi.mocked(db.getAllAlbums).mockReturnValue([album({ id: 'a', savedAt: daysAgo(2) })]);

    await expect(runRemindersForUser('u1')).resolves.toEqual({ sent: 1, skipped: 0 });
    expect(db.updateRemindersSent).toHaveBeenCalledWith('u1', 'a', [1]);
    expect(push.sendPush).toHaveBeenCalledTimes(1);
    expect(push.sendDigestPush).not.toHaveBeenCalled();
  });

  it('sends a single digest above the threshold', async () => {
    const due = Array.from({ length: DIGEST_THRESHOLD + 1 }, (_, i) => album({ id: `a${i}`, savedAt: daysAgo(2) }));
    vi.mocked(db.getAllAlbums).mockReturnValue(due);

    await expect(runRemindersForUser('u1')).resolves.toEqual({ sent: due.length, skipped: 0 });
    expect(push.sendDigestPush).toHaveBeenCalledWith('u1', due.length);
    expect(push.sendPush).not.toHaveBeenCalled();
    expect(db.updateRemindersSent).toHaveBeenCalledTimes(due.length);
  });
});
