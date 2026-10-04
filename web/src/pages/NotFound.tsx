import React from "react";
import { Card, EmptyState } from "../components/ui";

export function NotFoundPage() {
  return (
    <Card>
      <EmptyState title="Halaman tidak ditemukan" description="Periksa kembali tautan atau kembali ke dashboard." action={
        <a href="#/" className="btn-primary mt-2">Kembali ke Dashboard</a>
      } />
    </Card>
  );
}
