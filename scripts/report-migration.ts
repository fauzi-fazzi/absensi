import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { all, get } from "../server/src/db/index.ts";

const ROOT = join(import.meta.dir, "..");
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");

const roles = all<any>("SELECT role, COUNT(*) n FROM users GROUP BY role ORDER BY n DESC");
const report = {
  generated_at: new Date().toISOString(),
  source: { employees: "data/legacy/dt_pgw.xml", attendance: "data/legacy/dt_absen.xml" },
  counts: {
    employees: get<{ n: number }>("SELECT COUNT(*) n FROM employees")!.n,
    users: get<{ n: number }>("SELECT COUNT(*) n FROM users")!.n,
    departments: get<{ n: number }>("SELECT COUNT(*) n FROM departments")!.n,
    attendance_logs: get<{ n: number }>("SELECT COUNT(*) n FROM attendance_logs")!.n,
    legacy_scans: get<{ n: number }>("SELECT COUNT(*) n FROM legacy_scans")!.n,
  },
  roles: Object.fromEntries(roles.map((r) => [r.role, r.n])),
  merged_duplicate_nips: all<any>("SELECT detail FROM audit_logs WHERE action = 'employee.merged_duplicate' ORDER BY id").map((r) => JSON.parse(r.detail)),
  nip_normalized: all<any>("SELECT detail FROM audit_logs WHERE action = 'employee.nip_normalized' ORDER BY id").map((r) => JSON.parse(r.detail)),
  login: { username: "NIP atau PIN", password: "12345678", superadmin: { username: "superadmin", password: "demo1234" } },
};
writeFileSync(join(ROOT, `reports/import-legacy-final-${stamp}.json`), JSON.stringify(report, null, 2));

const rows = all<any>(`SELECT e.nip, e.name, u.username, u.role, e.position, d.name dept, e.legacy_pin
  FROM employees e JOIN users u ON u.employee_id = e.id LEFT JOIN departments d ON d.id = e.department_id ORDER BY e.name`);
const q = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const csv = ["NIP,Username,Nama,Password,Peran,Jabatan,Departemen,PIN"];
for (const r of rows) csv.push([r.nip, r.username, r.name, "12345678", r.role, r.position, r.dept, r.legacy_pin].map(q).join(","));
writeFileSync(join(ROOT, `reports/kredensial-pegawai-${stamp}.csv`), csv.join("\r\n"));
console.log(JSON.stringify(report.counts), report.roles);
console.log(`reports/import-legacy-final-${stamp}.json`);
console.log(`reports/kredensial-pegawai-${stamp}.csv`);
