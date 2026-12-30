import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import trans from '../src/frontend/locales/zh.js'

// Render the actual SFCs, including v-bind attribute groups and conditional fields.
let server
before(async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } })
  globalThis.window = { addEventListener() {} }
  globalThis.document = { addEventListener() {} }
  server = await createServer({
    configFile: false, plugins: [vue()], optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null }
  })
  const { http } = await server.ssrLoadModule('/src/frontend/utils/http.js')
  http.postByIndex = async () => ({ data: { credentials: [] } })
})
after(() => server.close())

async function render(name, props) {
  const component = await server.ssrLoadModule(`/src/frontend/views/admin/components/${name}.vue`)
  return renderToString(h(component.default, { trans, ...props }))
}

function field(html, name) {
  const input = html.match(/<input\b[^>]*>/g)?.find(tag => tag.includes(`name="${name}"`))
  assert.ok(input, `missing ${name}`)
  return input
}

function assertIgnored(input) {
  assert.match(input, /autocomplete="off"/)
  assert.match(input, /data-bwignore="true"/)
  assert.match(input, /data-1p-ignore="true"/)
}

test('admin login exposes labeled, fillable username and current password', async () => {
  const html = await render('AdminLogin', { loginForm: {}, passwordVisible: {} })
  for (const [name, purpose] of [['username', 'username'], ['password', 'current-password']]) {
    const input = field(html, name)
    assert.ok(input.includes(`autocomplete="${purpose}"`))
    assert.doesNotMatch(input, /data-bwignore|data-1p-ignore/)
    assert.match(input, /placeholder="[^"]+"/)
    assert.ok(html.includes(`for="login-${name}"`) && input.includes(`id="login-${name}"`))
  }
})

test('only explicit password changes advertise new credentials; service secrets stay excluded', async () => {
  const props = { settings: { username: 'demo', tg_bot_token: 'smtp://mail.example.com' }, passwordVisible: {} }
  const normal = await render('SettingsPanel', props)
  assertIgnored(field(normal, 'username'))
  assert.doesNotMatch(normal, /autocomplete="new-password"/)
  const changing = await render('SettingsPanel', { ...props, changeAdminPassword: true })
  assert.match(field(changing, 'username'), /autocomplete="username"/)
  for (const name of ['new-password', 'confirm-password']) {
    const input = field(changing, name)
    assert.match(input, /autocomplete="new-password"/)
    assert.match(input, /placeholder="[^"•]+"/)
    assert.doesNotMatch(input, /data-bwignore|data-1p-ignore/)
  }
  for (const name of ['smtp_password', 'app_password', 'jwt_secret', 'cloudflare_token']) {
    assertIgnored(field(changing, name))
  }
})

test('passkey verification pairs the current password with the account, not the device name', async () => {
  const html = await render('PasskeyManager', { available: true, active: true, username: 'demo' })
  assertIgnored(html.match(/<input[^>]+id="passkey-name"[^>]*>/)[0])
  const form = html.match(/<form\b[\s\S]*?<\/form>/)[0]
  assert.doesNotMatch(form, /passkey-name/)
  assert.match(field(form, 'username'), /value="demo"/)
  assert.match(field(form, 'password'), /autocomplete="current-password"/)
})

test('all eight node names and editable server fields have placeholders', async () => {
  const settings = await render('SettingsPanel', { settings: {}, passwordVisible: {} })
  const names = settings.match(/<input[^>]+ping-node-name[^>]*>/g)
  assert.equal(names.length, 8)
  for (const input of names) assert.match(input, /placeholder="[^"]+"/)
  for (const html of [
    await render('EditServerModal', { editForm: {}, settings: {} }),
    await render('BatchEditServersModal', { form: {}, enabled: {}, settings: {} })
  ]) {
    assert.ok(html.includes(trans.trafficAlertPlaceholder))
    for (const input of html.match(/<input\b[^>]+>/g)) {
      if (/type="(?:text|number)"/.test(input)) assert.match(input, /placeholder="[^"]+"/)
      if (input.includes('type="text"')) assertIgnored(input)
    }
  }
})
