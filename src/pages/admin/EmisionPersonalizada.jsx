import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { apiFetch } from '../../api/client';
import { useCongreso } from '../../context/CongresoContext';
import { MENSAJE_FRONTEND_URL_NO_CONFIGURADA } from '../../utils/mensajesCertificacion';
import { esRespuestaPerdida } from '../../utils/respuestaPerdida';
import { BotonDescargarCertificado } from '../../components/BotonDescargarCertificado';
import { Card } from '../../components/ui/Card';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { Table } from '../../components/ui/Table';
import { Badge } from '../../components/ui/Badge';
import { Alert } from '../../components/ui/Alert';
import { Spinner } from '../../components/ui/Spinner';

const MAX_NOMBRES = 50;
const LARGO_MAXIMO = 120;

const MENSAJE_SIN_RESPUESTA =
  'No se recibió la respuesta del servidor. La operación puede haber continuado. Repetirla es seguro: los nombres ya emitidos saldrán como «Ya existía».';

// Badge aplica `capitalize`: para "Ya existía" se anula y se respeta el texto tal cual.
const SIN_CAPITALIZAR = { textTransform: 'none' };

const ESTADOS = {
  emitido: { etiqueta: 'Emitido', variant: 'revisado' },
  ya_existia: { etiqueta: 'Ya existía', variant: 'default' },
  error: { etiqueta: 'Error', variant: 'rechazado' },
};

// Clave para detectar duplicados: sin tildes ni mayúsculas (igual que el backend).
function claveNombre(nombre) {
  return nombre.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function fueraDeLatin1(nombre) {
  return [...nombre].some((caracter) => caracter.codePointAt(0) > 0xff);
}

// Función pura: de la caja de texto a la lista que viaja al backend (strings recortados, con los
// espacios internos colapsados y sin líneas vacías) más los avisos que NO bloquean el envío. Los
// repetidos se envían igual: el backend los reporta como DUPLICADO_EN_LA_LISTA y emite uno de cada.
function procesarNombres(texto) {
  const nombres = texto
    .split(/\r?\n/)
    .map((linea) => linea.trim().replace(/\s+/g, ' '))
    .filter((linea) => linea !== '');
  const vistos = new Set();
  const clavesRepetidas = new Set();
  const repetidos = [];
  for (const nombre of nombres) {
    const clave = claveNombre(nombre);
    if (vistos.has(clave) && !clavesRepetidas.has(clave)) {
      clavesRepetidas.add(clave);
      repetidos.push(nombre);
    }
    vistos.add(clave);
  }
  return {
    nombres,
    repetidos,
    largos: nombres.filter((nombre) => nombre.length > LARGO_MAXIMO),
    raros: nombres.filter(fueraDeLatin1),
  };
}

function motivoResultado(resultado) {
  if (resultado.estado === 'ya_existia') return 'Ya tenía este certificado con esta plantilla';
  if (resultado.estado !== 'error') return '';
  switch (resultado.code) {
    case 'DUPLICADO_EN_LA_LISTA':
      return 'Repetido en la lista';
    case 'ERROR_INTERNO':
      return 'No se pudo emitir. Inténtalo de nuevo.';
    default:
      // VALIDATION_ERROR y cualquier otro: el motivo del servidor tal cual.
      return resultado.motivo ?? 'No se pudo emitir.';
  }
}

export function EmisionPersonalizada() {
  const { congreso } = useCongreso();
  const idCongreso = congreso?.id_congreso;
  const navigate = useNavigate();
  const location = useLocation();

  const [plantillas, setPlantillas] = useState([]);
  const [cargandoPlantillas, setCargandoPlantillas] = useState(true);
  const [errorPlantillas, setErrorPlantillas] = useState('');
  // Valor del <select> (string); viaja SIEMPRE como Number(idPlantilla).
  const [idPlantilla, setIdPlantilla] = useState('');
  const [texto, setTexto] = useState('');
  const [confirmarAbierto, setConfirmarAbierto] = useState(false);
  const [emitiendo, setEmitiendo] = useState(false);
  const [error, setError] = useState(null); // { variant, mensaje }
  const [resultado, setResultado] = useState(null);
  // El estado tarda un render en deshabilitar el botón: el ref corta el doble clic al instante.
  const enCurso = useRef(false);
  const ultimaCargaPlantillas = useRef(0);

  const cargarPlantillas = useCallback(() => {
    if (!idCongreso) return;
    const peticion = ++ultimaCargaPlantillas.current;
    const esVigente = () => peticion === ultimaCargaPlantillas.current;
    setCargandoPlantillas(true);
    setErrorPlantillas('');
    apiFetch(`/congresos/${idCongreso}/certificacion/plantillas-personalizadas`)
      .then((lista) => {
        if (!esVigente()) return;
        const activas = (Array.isArray(lista) ? lista : []).filter((p) => p.activo === true);
        setPlantillas(activas);
        // Si la elegida dejó de estar activa (o ya no existe), se quita la selección.
        setIdPlantilla((actual) => (activas.some((p) => String(p.id_plantilla) === actual) ? actual : ''));
      })
      .catch((err) => {
        if (esVigente()) setErrorPlantillas(err.message);
      })
      .finally(() => {
        if (esVigente()) setCargandoPlantillas(false);
      });
  }, [idCongreso]);

  useEffect(() => {
    cargarPlantillas();
  }, [cargarPlantillas]);

  const { nombres, repetidos, largos, raros } = procesarNombres(texto);
  const plantilla = plantillas.find((p) => String(p.id_plantilla) === idPlantilla) ?? null;
  const demasiados = nombres.length > MAX_NOMBRES;
  const puedeEmitir = plantilla !== null && nombres.length > 0 && !demasiados && !emitiendo;

  async function emitir() {
    setConfirmarAbierto(false);
    if (enCurso.current || !puedeEmitir) return;
    enCurso.current = true;
    setEmitiendo(true);
    setError(null);
    setResultado(null);
    try {
      const data = await apiFetch(`/congresos/${idCongreso}/certificacion/personalizados/emitir`, {
        method: 'POST',
        body: JSON.stringify({ id_plantilla: Number(plantilla.id_plantilla), destinatarios: nombres }),
      });
      setResultado(data);
      // En la caja quedan solo los nombres que fallaron (no los repetidos, que ya se emitieron una vez).
      const pendientes = (data?.resultados ?? [])
        .filter((r) => r.estado === 'error' && r.code !== 'DUPLICADO_EN_LA_LISTA')
        .map((r) => r.nombre);
      setTexto(pendientes.join('\n'));
    } catch (err) {
      if (err.status === 401) {
        navigate('/login', { replace: true, state: { from: location } });
        return;
      }
      if (esRespuestaPerdida(err)) {
        setError({ variant: 'warning', mensaje: MENSAJE_SIN_RESPUESTA });
      } else if (err.code === 'PLANTILLA_INACTIVA') {
        setError({ variant: 'error', mensaje: 'Esa plantilla está inactiva.' });
        cargarPlantillas();
      } else if (err.code === 'PLANTILLA_NOT_FOUND') {
        setError({ variant: 'error', mensaje: 'Esa plantilla ya no existe.' });
        cargarPlantillas();
      } else if (err.code === 'FRONTEND_URL_NO_CONFIGURADA') {
        setError({ variant: 'error', mensaje: MENSAJE_FRONTEND_URL_NO_CONFIGURADA });
      } else {
        // VALIDATION_ERROR y el resto: mensaje del servidor.
        setError({ variant: 'error', mensaje: err.message });
      }
    } finally {
      enCurso.current = false;
      setEmitiendo(false);
    }
  }

  const avisos = [
    repetidos.length > 0 && `Hay nombres repetidos: ${repetidos.join(', ')}. Solo se emitirá uno de cada.`,
    largos.length > 0 && `Nombre(s) muy largo(s): ${largos.join(', ')}`,
    raros.length > 0 && `Algunos caracteres pueden no verse bien en el PDF: ${raros.join(', ')}`,
  ].filter(Boolean);

  const rutaEditor = `/congresos/${idCongreso}/admin/editor-certificado`;

  return (
    <div className="flex flex-col gap-6 pt-6">
      <div>
        <h1 className="font-sans text-2xl font-bold text-text-primary">Emitir certificados personalizados</h1>
        <p className="mt-1 text-sm text-text-muted">
          Emite certificados con una plantilla personalizada escribiendo el nombre de cada persona.
        </p>
      </div>

      <Card className="flex flex-col gap-5">
        {cargandoPlantillas && plantillas.length === 0 ? (
          <div className="flex items-center gap-2 text-sm text-text-muted">
            <Spinner className="size-4" />
            Cargando plantillas…
          </div>
        ) : errorPlantillas ? (
          <Alert variant="error" className="flex flex-wrap items-center justify-between gap-3">
            <span>{errorPlantillas}</span>
            <Button type="button" size="sm" variant="secondary" onClick={cargarPlantillas}>
              Reintentar
            </Button>
          </Alert>
        ) : plantillas.length === 0 ? (
          <p className="text-sm text-text-muted">
            Aún no hay plantillas personalizadas activas.{' '}
            <Link to={rutaEditor} className="font-medium text-accent underline">
              Ir al Editor de certificados
            </Link>
          </p>
        ) : (
          <div className="w-full sm:w-96">
            <Select
              label="Plantilla"
              value={idPlantilla}
              disabled={emitiendo}
              onChange={(e) => setIdPlantilla(e.target.value)}
            >
              <option value="">Selecciona una plantilla</option>
              {plantillas.map((p) => (
                <option key={p.id_plantilla} value={String(p.id_plantilla)}>
                  {p.nombre}
                </option>
              ))}
            </Select>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <Textarea
            label="Nombres (uno por línea)"
            rows={8}
            value={texto}
            disabled={emitiendo}
            placeholder={'María Fernanda Gómez\nJosé Ñáñez'}
            onChange={(e) => setTexto(e.target.value)}
          />
          <p className={clsx('text-xs', demasiados ? 'text-error-text' : 'text-text-muted')}>
            {nombres.length} {nombres.length === 1 ? 'nombre' : 'nombres'}
            {demasiados && ` · Máximo ${MAX_NOMBRES} nombres por envío`}
          </p>
          <p className="text-xs text-text-muted">
            Escribe cada nombre tal como debe verse en el certificado, con tildes y mayúsculas. Los certificados no
            quedan vinculados a ninguna cuenta: tú descargas el PDF y lo envías.
          </p>
        </div>

        <Button
          type="button"
          size="lg"
          loading={emitiendo}
          disabled={!puedeEmitir}
          onClick={() => setConfirmarAbierto(true)}
          className="self-start"
        >
          Emitir certificados
        </Button>
        {emitiendo && (
          <div className="flex items-center gap-2 text-sm text-text-muted">
            <Spinner className="size-4 text-accent" />
            Esto puede tardar. No cierres la página.
          </div>
        )}
        {error && <Alert variant={error.variant}>{error.mensaje}</Alert>}
      </Card>

      {resultado && (
        <Card className="flex flex-col gap-4">
          <div>
            <h2 className="font-sans text-lg font-semibold text-text-primary">Resultado</h2>
            <p className="mt-1 text-sm text-text-muted">
              {resultado.emitidos ?? 0} emitidos · {resultado.ya_existian ?? 0} ya existían · {resultado.errores ?? 0}{' '}
              con error
            </p>
          </div>
          <Table>
            <Table.Head>
              <tr>
                <Table.HeadCell>Nombre</Table.HeadCell>
                <Table.HeadCell>Estado</Table.HeadCell>
                <Table.HeadCell>Motivo</Table.HeadCell>
                <Table.HeadCell>Acciones</Table.HeadCell>
              </tr>
            </Table.Head>
            <tbody>
              {(resultado.resultados ?? []).map((r, i) => {
                const estado = ESTADOS[r.estado] ?? { etiqueta: r.estado, variant: 'default' };
                const descargable = (r.estado === 'emitido' || r.estado === 'ya_existia') && r.id_certificado != null;
                return (
                  <Table.Row key={`${i}-${r.nombre}`}>
                    <Table.Cell className="min-w-44">{r.nombre}</Table.Cell>
                    <Table.Cell>
                      <Badge variant={estado.variant} style={SIN_CAPITALIZAR}>
                        {estado.etiqueta}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell className="min-w-44 text-text-muted">{motivoResultado(r) || '—'}</Table.Cell>
                    <Table.Cell>
                      {descargable ? (
                        <BotonDescargarCertificado
                          idCongreso={idCongreso}
                          idCertificado={r.id_certificado}
                          personalizado
                          size="sm"
                        />
                      ) : (
                        '—'
                      )}
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </tbody>
          </Table>
          <Link
            to={`/congresos/${idCongreso}/admin/certificados-emitidos?tipo=personalizado`}
            className="self-start text-sm font-medium text-accent underline"
          >
            Ver en la tabla de certificados
          </Link>
        </Card>
      )}

      <Modal open={confirmarAbierto} onClose={() => setConfirmarAbierto(false)} title="Emitir certificados">
        <div className="flex flex-col gap-4">
          <p className="text-sm text-text-primary">
            Se emitirán {nombres.length} certificados con la plantilla «{plantilla?.nombre}».
          </p>
          {avisos.map((aviso) => (
            <Alert key={aviso} variant="warning">
              {aviso}
            </Alert>
          ))}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="primary" autoFocus onClick={() => setConfirmarAbierto(false)}>
              Cancelar
            </Button>
            <Button type="button" variant="secondary" disabled={!puedeEmitir} onClick={emitir}>
              Emitir
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
