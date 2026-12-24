import { randomBytes, randomUUID, pbkdf2Sync } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'

// Only a random salt and a derived key enter the SQL. Never put the password in it.
export function adminSQL(password) {
  const salt = randomUUID()
  const key = pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex')
  return (
    "INSERT INTO app_state(key, value) VALUES ('admin', 'pbkdf2:" +
    salt +
    ':' +
    key +
    "') ON CONFLICT(key) DO NOTHING;\n"
  )
}

if (import.meta.main) {
  const folder = new URL('./private/', import.meta.url)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const password = randomBytes(24).toString('base64url')
  const options = { flag: 'wx', mode: 0o600 }
  writeFileSync(new URL('admin-password.txt', folder), password + '\n', options)
  writeFileSync(new URL('init-admin.sql', folder), adminSQL(password), options)
  console.log(
    '已生成 private/admin-password.txt 和 private/init-admin.sql。仅供首次部署使用，请勿分享。'
  )
}

