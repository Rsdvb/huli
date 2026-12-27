// Huli: what a tab emulates (browser_emulate), applied over its debugger. A device's size is the
// tab's viewport, which views.ts lays the page out at; the rest are the DevTools protocol's own
// overrides, which stay with the page across its navigations until changed. Nothing is sent for a
// tab that emulates nothing.

import type { PageSize } from '@shared/browser'
import type { BrowserEmulation, EmulatedDevice } from '@shared/browser-args'

type Send = (method: string, params?: Record<string, unknown>) => Promise<unknown>

/** A mobile browser's user agent for a device, with this Chromium's version where it shows one. */
export function deviceUserAgent(
  agent: EmulatedDevice['agent'],
  chrome = process.versions.chrome ?? '130.0.0.0',
): string | null {
  const major = chrome.split('.')[0] ?? '130'
  switch (agent) {
    case 'ios':
      return 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
    case 'ipad':
      return 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
    case 'android':
      return `Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`
    default:
      return null
  }
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * Sends the overrides that differ between `before` and `after`, or all of `after` with `all`, as
 * when a tab's page was made again. `userAgent` is the partition's own, which a locale keeps while
 * it changes only the languages the page is sent. Throws the first command that fails.
 */
export async function applyEmulation(
  send: Send,
  before: BrowserEmulation,
  after: BrowserEmulation,
  userAgent: string,
  all = false,
): Promise<void> {
  const changed = (key: keyof BrowserEmulation): boolean => all || !same(before[key], after[key])
  if (changed('device') || changed('locale')) {
    const agent = deviceUserAgent(after.device?.agent ?? null)
    if (agent === null && after.locale === null) {
      // An empty agent takes the override off.
      await send('Emulation.setUserAgentOverride', { userAgent: '' })
    } else {
      await send('Emulation.setUserAgentOverride', {
        userAgent: agent ?? userAgent,
        ...(after.locale ? { acceptLanguage: after.locale } : {}),
      })
    }
  }
  if (changed('device')) {
    const touch = after.device?.touch ?? false
    await send('Emulation.setTouchEmulationEnabled', {
      enabled: touch,
      ...(touch ? { maxTouchPoints: 5 } : {}),
    })
    await send('Emulation.setEmitTouchEventsForMouse', {
      enabled: touch,
      ...(touch ? { configuration: after.device?.mobile ? 'mobile' : 'desktop' } : {}),
    })
  }
  if (changed('colorScheme') || changed('reducedMotion')) {
    const features: { name: string; value: string }[] = []
    if (after.colorScheme) features.push({ name: 'prefers-color-scheme', value: after.colorScheme })
    if (after.reducedMotion) {
      features.push({ name: 'prefers-reduced-motion', value: after.reducedMotion })
    }
    await send('Emulation.setEmulatedMedia', { media: '', features })
  }
  if (changed('locale')) {
    await send('Emulation.setLocaleOverride', after.locale ? { locale: after.locale } : {})
  }
  if (changed('timezone')) {
    await send('Emulation.setTimezoneOverride', { timezoneId: after.timezone ?? '' })
  }
  if (changed('geolocation')) {
    // Turned off, the override stays as "position unavailable" rather than being cleared: a page
    // that watched the position while it was granted must never get the computer's own.
    const at = after.geolocation
    await send(
      'Emulation.setGeolocationOverride',
      at ? { latitude: at.latitude, longitude: at.longitude, accuracy: at.accuracy } : {},
    )
  }
  if (changed('network')) {
    const net = after.network
    await send(
      'Network.emulateNetworkConditions',
      net
        ? {
            offline: net.offline,
            latency: net.latencyMs,
            downloadThroughput: net.offline ? 0 : (net.downloadKbps * 1000) / 8,
            uploadThroughput: net.offline ? 0 : (net.uploadKbps * 1000) / 8,
          }
        : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
    )
  }
}

/** The emulation in a line, as the agent reads it. */
export function emulationText(emulation: BrowserEmulation): string {
  const parts: string[] = []
  const { device, network, geolocation } = emulation
  if (device) {
    parts.push(
      `${device.label ?? 'a custom viewport'} at ${device.width}x${device.height}` +
        `${device.scale === 1 ? '' : ` @${device.scale}x`}${device.touch ? ' with touch' : ''}`,
    )
  }
  if (emulation.colorScheme) parts.push(`${emulation.colorScheme} color scheme`)
  if (emulation.reducedMotion === 'reduce') parts.push('reduced motion')
  if (emulation.reducedMotion === 'no-preference') parts.push('no motion preference')
  if (emulation.locale) parts.push(`locale ${emulation.locale}`)
  if (emulation.timezone) parts.push(`time zone ${emulation.timezone}`)
  if (geolocation) parts.push(`location ${geolocation.latitude}, ${geolocation.longitude}`)
  if (network) {
    parts.push(
      network.offline
        ? 'offline'
        : network.preset
          ? `${network.preset} network`
          : `a network of ${network.downloadKbps} kbps down, ${network.uploadKbps} up, ${network.latencyMs} ms`,
    )
  }
  return parts.length === 0 ? 'nothing' : parts.join(', ')
}

/** The emulation as `browser_emulate` answers it, in the tool's own argument names. */
export function emulationValue(emulation: BrowserEmulation): Record<string, unknown> {
  const { device, network, geolocation } = emulation
  return {
    device: device
      ? {
          name: device.label,
          width: device.width,
          height: device.height,
          device_scale_factor: device.scale,
          mobile: device.mobile,
          touch: device.touch,
        }
      : null,
    color_scheme: emulation.colorScheme,
    reduced_motion: emulation.reducedMotion,
    locale: emulation.locale,
    timezone: emulation.timezone,
    geolocation,
    network: network
      ? (network.preset ?? {
          latency_ms: network.latencyMs,
          download_kbps: network.downloadKbps,
          upload_kbps: network.uploadKbps,
        })
      : null,
  }
}

/** How many device pixels a CSS pixel takes on a phone and a tablet; others take the screen's. */
const PIXEL_RATIO: Partial<Record<PageSize['name'], number>> = { phone: 3, tablet: 2 }

/**
 * `Emulation.setDeviceMetricsOverride` for a page of `size` that draws at `scale` in its view;
 * Huli: `ratio` is an emulated device's pixel ratio.
 */
export function metricsOf(size: PageSize, scale: number, ratio?: number): Record<string, unknown> {
  return {
    width: size.width,
    height: size.height,
    deviceScaleFactor: ratio ?? PIXEL_RATIO[size.name] ?? 0,
    mobile: size.mobile,
    scale,
    // A phone's screen is as large as its page; a desktop page keeps the real screen's.
    ...(size.mobile ? { screenWidth: size.width, screenHeight: size.height } : {}),
    // The view keeps the box the pane has for it.
    dontSetVisibleSize: true,
  }
}

/** The device a size lays a page out as, beyond its size; null for a desktop's. */
export function deviceOf(size: PageSize | undefined): PageSize['name'] | null {
  return size?.mobile ? size.name : null
}

/**
 * What a page laid out as a phone or a tablet is told beyond its size: touch, and the user agent of
 * Chromium on Android with its client hints, so that pages which ask either take their mobile
 * layout. For any other size, or none, the page's own come back.
 */
export function deviceCommands(
  size: PageSize | null,
  locale: string | null = null,
  userAgent = '',
): [string, Record<string, unknown>][] {
  // Huli: a locale browser_emulate set keeps the languages the page is sent.
  const languages = locale ? { acceptLanguage: locale } : {}
  if (!size?.mobile) {
    return [
      ['Emulation.setTouchEmulationEnabled', { enabled: false }],
      // An empty user agent ends the override.
      ['Emulation.setUserAgentOverride', locale ? { userAgent, ...languages } : { userAgent: '' }],
    ]
  }
  const phone = size.name === 'phone'
  const version = process.versions.chrome ?? '144.0.0.0'
  const major = version.split('.')[0]
  return [
    ['Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }],
    [
      'Emulation.setUserAgentOverride',
      {
        userAgent:
          `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) ` +
          `Chrome/${major}.0.0.0 ${phone ? 'Mobile ' : ''}Safari/537.36`,
        platform: 'Linux armv8l',
        ...languages,
        userAgentMetadata: {
          brands: [
            { brand: 'Chromium', version: major },
            { brand: 'Not_A Brand', version: '24' },
          ],
          fullVersionList: [
            { brand: 'Chromium', version },
            { brand: 'Not_A Brand', version: '24.0.0.0' },
          ],
          platform: 'Android',
          platformVersion: '10.0.0',
          architecture: '',
          model: '',
          mobile: phone,
        },
      },
    ],
  ]
}
