/** Master data perusahaan: jabatan (dari "jabatan akg.xls") dan cuti normatif (dari "Cuti Normatif.xls"). */
import { run } from "./index.ts";

/** Daftar jabatan PT Amarilys Karisma Gemilang. */
export const AKG_POSITIONS = [
  "PRODUCTION JUNIOR STAFF", "PURCHASING STAFF", "QC ADMINISTRATOR", "QC INPROCESS OPERATOR",
  "QC INSPECTOR INCOMING OPERATOR", "QC SUPERVISOR", "QE ENGINEER STAFF",
  "RAW MATERIAL AND SPAREPART JR. STAFF", "REPAIR & PREPARATION SUPERVISOR", "RAW MATERIAL OPERATOR",
  "SHIFT MECHANIC", "SHIFT UTILITY COORDINATOR", "TECHICAL TOOLING PREPARATION", "TEMI STAFF",
  "TOOLING ENGINEER STAFF", "TOOLING ENGINEER SUPERVISOR", "TOYS WAREHOUSE OPERATOR",
  "UTILITY DAY SHIFT OPERATOR", "UTILITY SHIFT COORDINATOR", "UTILITY SHIFT OPERATOR",
  "WAREHOUSE & DISTRIBUTION SHIFT A", "WAREHOUSE & DISTRIBUTION SHIFT B", "WAREHOUSE OPERATOR",
  "ACCOUNTING & FINANCE JR. MANAGER", "ADMINISTRATOR PRODUKTION", "ANGGOTA SECURITY",
  "CASHER STAFF", "DRIVER", "ENGINEERING JUNIOR STAFF", "R- ENGINEERING STAFF",
  "FG. FOOD & TOYS JR. STAFF", "FINANCE JR. STAFF", "FOOD WAREHOUSE OPERATOR",
  "GUDANG BBP OPERATOR", "INCOMING MATERIAL & BBP JR. STAFF", "INVENTORY CONTROL",
  "IT SUPORT", "MACHINING OPERATOR", "MACHINING SUPERVISOR", "MANAGEMENT TRAINEE",
  "MANUAL MACH. & POLISHING OPERATOR", "MECHANIC NON SHIFT COORDINATOR", "MACHINING",
  "MECHANICAL SUPERVISOR", "MEDICAL STAFF", "MIXING / CHUSHER LEADER", "MIXING / CHUSHER OPERATOR",
  "MOLD PREPARATION OPERATOR", "MOLD SHOP PE OPERATOR", "MONTIR", "NON SHIFT MECHANIC",
  "OPERATOR", "PERSONALIA STAFF", "PREVENTIVE MAINTENANCE MOLD OPERATOR",
  "Manager", "Staff", "Admin", "Cleaning Service", "MAGANG ASTRATECH",
] as const;

/** Jenis cuti beserta jatah hari (Cuti Normatif.xls + cuti tahunan). */
export const LEAVE_TYPE_SEED = [
  { code: "CUTI_TAHUNAN", name: "Cuti Tahunan", days: 12, category: "annual", doc: 0, sort: 0 },
  { code: "CUTI_HAMIL", name: "Cuti Hamil", days: 45, category: "normative", doc: 1, sort: 1 },
  { code: "CUTI_MENIKAH", name: "Cuti Menikah", days: 3, category: "normative", doc: 1, sort: 2 },
  { code: "CUTI_KHITAN", name: "Cuti Khitan Anak", days: 2, category: "normative", doc: 0, sort: 3 },
  { code: "CUTI_MENIKAHKAN_ANAK", name: "Cuti Menikahkan Anak", days: 2, category: "normative", doc: 1, sort: 4 },
  { code: "CUTI_MENINGGAL", name: "Cuti Keluarga Meninggal", days: 1, category: "normative", doc: 1, sort: 5 },
  { code: "CUTI_PINDAH", name: "Cuti Pindah Rumah", days: 3, category: "normative", doc: 0, sort: 6 },
  { code: "CUTI_BAPTIS", name: "Cuti Membabtiskan Anak", days: 2, category: "normative", doc: 0, sort: 7 },
] as const;

/** Sinkronkan master data jabatan & jenis cuti (idempoten, aman dijalankan tiap start). */
export function syncMasterData() {
  for (const name of AKG_POSITIONS) run("INSERT OR IGNORE INTO positions(name) VALUES(?)", name);
  for (const lt of LEAVE_TYPE_SEED) {
    run(
      `INSERT INTO leave_types(code, name, days, category, requires_document, sort_order)
       VALUES(?, ?, ?, ?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET name=excluded.name, days=excluded.days,
         category=excluded.category, requires_document=excluded.requires_document, sort_order=excluded.sort_order`,
      lt.code, lt.name, lt.days, lt.category, lt.doc, lt.sort,
    );
  }
}
