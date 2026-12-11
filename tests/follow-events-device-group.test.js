// settings › stream events with no account: the channels hidden on this device are listed, each with a button to
// show it again; a signed-in person keeps the account's manager. Real code: feDeviceGroup / feAction / feGroupHtml.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'follow-events-ui.js'), 'utf8')
const cut = (from, to) => SRC.slice(SRC.indexOf(from), SRC.indexOf(to, SRC.indexOf(from)))
const NOTE = cut('function feNoteGroup', 'function feDeviceGroup')
const DEVICE = cut('function feDeviceGroup', 'function feGameRowHtml')
const ACTION = cut('function feAction(el)', '/** a key pressed on a focused settings row')

function rig({ token = false, device = [] } = {}) {
  const shown = []
  const hsFollowDevice = new Map(device.map((c) => [`twitch|${c}`, { platform: 'twitch', channel: c }]))
  let repaints = 0
  const g = {
    t: (k, a = []) => `${k}${a.length ? `:${a.join(',')}` : ''}`,
    escapeHtml: (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
    hsFollowDevice,
    hsFollowDeviceShow: (k) => {
      shown.push(k)
      hsFollowDevice.delete(k)
    },
    feRepaint: () => repaints++,
    hsAuthToken: token,
    feData: { failedAt: 0 },
  }
  const mod = new Function(...Object.keys(g), `${NOTE}\n${DEVICE}\n${ACTION}\nreturn { feDeviceGroup, feAction }`)(
    ...Object.values(g),
  )
  return { ...mod, shown, hsFollowDevice, repaints: () => repaints }
}

describe('signed out', () => {
  test('the note says where the list lives, and each hidden channel has a show button', () => {
    const html = rig({ device: ['kai', 'lee'] }).feDeviceGroup('<div>T</div>')
    expect(html).toContain('mc_fe_device_note')
    expect(html).toContain('mc_fe_device_show:kai')
    expect(html).toContain('data-fe-key="twitch|lee"')
    expect(html).not.toContain('mc_main_cw_signin')
  })
  test('nothing hidden: just the note', () => {
    const html = rig().feDeviceGroup('<div>T</div>')
    expect(html).toContain('mc_fe_device_note')
    expect(html).not.toContain('data-fe-action')
  })
  test('the show button takes the channel off the list and repaints', () => {
    const r = rig({ device: ['kai'] })
    r.feAction({ dataset: { feAction: 'dev-show', feKey: 'twitch|kai' } })
    expect(r.shown).toEqual(['twitch|kai'])
    expect(r.hsFollowDevice.size).toBe(0)
    expect(r.repaints()).toBe(1)
  })
})

test('the group draws the device list only when the login is KNOWN gone; null still says sign in', () => {
  expect(SRC).toContain("hsAuthToken === false ? feDeviceGroup(title) : feNoteGroup(title, t('mc_main_cw_signin'))")
})
