# Alcaidía Lavalle · Personal y detenidos

Sistema web: GitHub Pages (frontend) + Supabase (base de datos, login y tiempo real).

## Roles

| Rol       | Qué puede hacer                                                        |
|-----------|------------------------------------------------------------------------|
| `admin`   | Todo, incluido crear usuarios y cambiar roles                          |
| `usuario` | Carga personal, presentismo, detenidos, partes, recordatorios, alertas |
| `visual`  | Solo lectura (ve todo, no modifica nada)                               |

Los usuarios nuevos entran como `visual` por defecto.

## 1. Crear el proyecto en Supabase

1. Entrá a supabase.com, creá un proyecto (región South America si está disponible).
2. Abrí **SQL Editor → New query**, pegá el contenido de `supabase/schema.sql` y ejecutalo (**Run**).
3. **Authentication → Providers → Email**: dejá habilitado el login con email y contraseña.
4. **Authentication → Sign In / Providers**: desactivá **Allow new users to sign up**. Así nadie se registra solo; los usuarios los crea el administrador.

## 2. Crear los tres accesos de prueba

En **Authentication → Users → Add user → Create new user** creá estos tres (tildá *Auto Confirm User*):

| Correo (ejemplo)            | Rol        |
|-----------------------------|------------|
| admin@alcaidia.test         | admin      |
| usuario@alcaidia.test       | usuario    |
| visual@alcaidia.test        | visual     |

Después de crearlos, en **SQL Editor** asigná el rol a cada uno (reemplazá los correos por los reales):

```sql
update profiles set rol = 'admin',   nombre = 'Administrador' where id = (select id from auth.users where email = 'admin@alcaidia.test');
update profiles set rol = 'usuario', nombre = 'Usuario de carga' where id = (select id from auth.users where email = 'usuario@alcaidia.test');
update profiles set rol = 'visual',  nombre = 'Consulta' where id = (select id from auth.users where email = 'visual@alcaidia.test');
```

Para dar de baja a alguien sin borrarlo: `update profiles set activo = false where id = ...;`

## 3. Conectar el frontend

Copiá los dos valores de **Project Settings → API**:

- **Project URL** → `SUPABASE_URL` en `js/config.js`
- **anon public key** → `SUPABASE_ANON_KEY` en `js/config.js`

Nunca uses la `service_role` key en el frontend.

## 4. Publicar en GitHub Pages

1. Creá un repositorio (puede ser privado con GitHub Pro; en público la URL es visible igual, por eso el acceso lo controla Supabase).
2. Subí todo el contenido de esta carpeta (`index.html`, `css/`, `js/`, `supabase/`, `README.md`).
3. **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `/ (root)`**.
4. En unos minutos queda disponible en `https://USUARIO.github.io/NOMBRE-REPO/`.

## Probar

- Entrá con cada cuenta y verificá:
  - `admin` y `usuario` ven los botones de carga; `visual` no.
  - Al pasar un detenido a **Traslado**, **Comparendo**, **Hospitalizado** o **Soltura**, aparece una alerta en **Resumen** en vivo (sin recargar) para los demás usuarios conectados.
- Probá en el celular: el menú de navegación se desplaza en horizontal y las tablas se deslizan sin romper la pantalla.

## Notas de seguridad

- Los datos de detenidos y de personal son sensibles. Las reglas de acceso están en la base (RLS), no solo en la pantalla: aunque alguien modifique el JavaScript, Supabase rechaza lo que su rol no puede hacer.
- La sección de partes indica no cargar diagnósticos médicos. Mantener esa regla.
- Hacé backups periódicos desde **Database → Backups** (en el plan gratuito son limitados; evaluá el plan Pro para uso institucional).
