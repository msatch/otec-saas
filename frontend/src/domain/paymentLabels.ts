const labels: Record<string, string> = {
  approved: 'Pago aprobado',
  authorized: 'Renovación autorizada',
  cancelled: 'Cancelada',
  canceled: 'Cancelada',
  paused: 'Pausada',
  pending: 'Pendiente',
  rejected: 'Cobro rechazado',
  creating: 'Preparando autorización',
  scheduled: 'Programado',
  charged_back: 'Contracargo',
  in_mediation: 'En revisión',
  refunded: 'Reembolsado',
  failed: 'Fallido',
  trialing: 'En prueba',
  active: 'Vigente',
  expired: 'Vencida',
  past_due: 'En mora',
  pending_payment: 'Pendiente de pago',
  owner: 'Dueño',
  admin: 'Administrador OTEC',
  consultant: 'Consultor',
  quality_coordinator: 'Encargado de Calidad',
};
export function paymentLabel(code: string) {
  return labels[code] ?? code;
}
