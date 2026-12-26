import { ExecArgs } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import * as fs from "fs"

/**
 * Create the first admin user without ever putting the password on a command line.
 *
 * The password is read from a chmod-600 file (default ~/.config/drscent/admin.pw).
 * Idempotent: if the auth identity already exists, it reports and exits without changes.
 *
 * Run:  npx medusa exec ./src/scripts/create-admin.ts
 */
export default async function createAdmin({ container }: ExecArgs) {
  const email = process.env.ADMIN_EMAIL ?? "hossammasoud1993@gmail.com"
  const pwFile = process.env.ADMIN_PW_FILE ?? `${process.env.HOME}/.config/drscent/admin.pw`

  if (!fs.existsSync(pwFile)) {
    throw new Error(`password file not found: ${pwFile} (create it with chmod 600 first)`)
  }
  const password = fs.readFileSync(pwFile, "utf8").trim()
  if (password.length < 12) {
    throw new Error("password in file is shorter than 12 characters")
  }

  const authService = container.resolve(Modules.AUTH)
  const userService = container.resolve(Modules.USER)

  const existing = await userService.listUsers({ email })
  if (existing.length) {
    console.log(`SKIP: user already exists -> ${email} (id ${existing[0].id})`)
    return
  }

  const reg = await authService.register("emailpass", { body: { email, password } })
  if (!reg.success || !reg.authIdentity) {
    throw new Error(`auth register failed: ${reg.error ?? "unknown error"}`)
  }

  const user = await userService.createUsers({ email })
  await authService.updateAuthIdentities({
    id: reg.authIdentity.id,
    app_metadata: { user_id: user.id },
  })

  console.log(`CREATED: admin user ${email} (user ${user.id}, auth identity ${reg.authIdentity.id})`)
}
