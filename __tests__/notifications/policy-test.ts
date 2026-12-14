import {
  CHANNELS,
  alertNotificationContent,
  channelFor,
  screenForNotification,
  shouldNotify,
} from '@/notifications/policy';

describe('shouldNotify (D18)', () => {
  it('always notifies for critical and urgent, even with warnings muted', () => {
    expect(shouldNotify('CRITICAL', false)).toBe(true);
    expect(shouldNotify('URGENT', false)).toBe(true);
  });

  it('notifies for warnings unless muted', () => {
    expect(shouldNotify('WARNING', true)).toBe(true);
    expect(shouldNotify('WARNING', false)).toBe(false);
  });

  it('never notifies for info or unknown levels', () => {
    expect(shouldNotify('INFO', true)).toBe(false);
    expect(shouldNotify(null, true)).toBe(false);
  });
});

describe('channelFor', () => {
  it('puts warnings on their own channel', () => {
    expect(channelFor('WARNING')).toBe(CHANNELS.warning);
    expect(channelFor('CRITICAL')).toBe(CHANNELS.urgent);
    expect(channelFor('URGENT')).toBe(CHANNELS.urgent);
  });
});

describe('alertNotificationContent', () => {
  it('names the level and trailer', () => {
    expect(alertNotificationContent('CRITICAL', 'Trailer 12', 'Trailer unplugged')).toEqual({
      title: 'Critical · Trailer 12',
      body: 'Trailer unplugged',
    });
  });

  it('works without a trailer name', () => {
    expect(alertNotificationContent('WARNING', null, 'Left tail: not reporting').title).toBe('Warning alert');
  });
});

describe('screenForNotification', () => {
  it('opens the lamp for an alert about one lamp', () => {
    expect(screenForNotification({ kind: 'alert', mac: 'AA:BB:CC:DD:EE:FF' })).toEqual({
      pathname: '/lamp/[mac]',
      params: { mac: 'AA:BB:CC:DD:EE:FF' },
    });
  });

  it('opens Home for trailer-wide alerts, connection changes and anything unknown', () => {
    expect(screenForNotification({ kind: 'alert', mac: null })).toBe('/');
    expect(screenForNotification({ kind: 'connected' })).toBe('/');
    expect(screenForNotification({ kind: 'connection-lost' })).toBe('/');
    expect(screenForNotification(undefined)).toBe('/');
    expect(screenForNotification({ kind: 'alert', mac: 42 })).toBe('/');
  });
});
