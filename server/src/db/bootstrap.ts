/** Pembuatan Super Admin pertama pada instalasi baru (tanpa seed demo). */
import { all, get, insert } from "./index.ts";

export async function createBootstrapAdmin(email: string, password: string, name = "Administrator"): Promise<{ userId: number; employeeId: number } | null> {
  if (!email || !password) return null;
  if (get("SELECT id FROM users LIMIT 1")) return null;

  const dept = get<{ id: number }>("SELECT id FROM departments WHERE code = 'IT'")
    ?? all<{ id: number }>("SELECT id FROM departments ORDER BY id LIMIT 1")[0]
    ?? null;

  let nip = "ADM-001";
  for (let i = 2; get("SELECT id FROM employees WHERE nip = ?", nip); i++) nip = `ADM-${String(i).padStart(3, "0")}`;

  const employeeId = insert("employees", {
    nip,
    name: name.slice(0, 100),
    email: email.toLowerCase().slice(0, 100),
    position: "Super Admin",
    department_id: dept?.id ?? null,
    status: "active",
    enrollment_status: "not_enrolled",
    join_date: new Date().toISOString().slice(0, 10),
    timezone: process.env.APP_TIMEZONE || "Asia/Jakarta",
  });
  const userId = insert("users", {
    email: email.toLowerCase(),
    password_hash: await Bun.password.hash(password, { algorithm: "argon2id" }),
    role: "superadmin",
    employee_id: employeeId,
    is_active: 1,
  });
  return { userId, employeeId };
}
