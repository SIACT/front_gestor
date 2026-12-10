// Cortes del proxy (gateway/timeout de Cloudflare o del hosting): el backend pudo seguir procesando.
export const STATUS_SIN_RESPUESTA = [502, 503, 504, 524];

// apiFetch: un fetch que lanza (red caída, conexión cortada) llega sin status; un corte del proxy
// llega con status 502/503/504/524. En ambos casos no se sabe si la operación terminó.
export function esRespuestaPerdida(err) {
  return err.status === undefined || STATUS_SIN_RESPUESTA.includes(err.status);
}
