import http.server
import socketserver
import json
import os
import time
import urllib.parse
import sqlite3
import math
import zipfile
import shutil
import geopandas as gpd
from shapely.geometry import Polygon, MultiPolygon
from pyproj import CRS

PORT = int(os.environ.get("GEOPORT", 8000))
# Diretório de vetores configurável via variável de ambiente GEODATA_DIR.
# Fallback automático para a pasta "01 VETORES" ao lado deste script, tornando
# o projeto portável entre máquinas sem editar o código.
DEFAULT_VECTORS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "01 VETORES")
VECTORS_DIR = os.environ.get("GEODATA_DIR", DEFAULT_VECTORS_DIR)

# Ensure vectors directory exists
if not os.path.exists(VECTORS_DIR):
    os.makedirs(VECTORS_DIR)

def get_db_connection(gpkg_path):
    """Establishes connection to GeoPackage (which is an SQLite database).

    Configura timeout de bloqueio (5 s) e modo WAL para evitar "database is
    locked" em acessos concorrentes do servidor multithread.
    """
    conn = sqlite3.connect(gpkg_path, timeout=5.0)
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA busy_timeout=5000;")
    except sqlite3.Error:
        # Alguns arquivos podem ser somente leitura; ignora silenciosamente.
        pass
    return conn

def initialize_metadata_table(gpkg_path, file_name):
    """Creates project_metadata table if it doesn't exist and populates it with defaults."""
    conn = get_db_connection(gpkg_path)
    cursor = conn.cursor()
    try:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS project_metadata (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nome TEXT,
                rotulo TEXT,
                endereco TEXT,
                art TEXT,
                interessado TEXT,
                proprietario TEXT,
                profissional TEXT,
                crea TEXT,
                codigo_credenciado TEXT,
                municipio TEXT,
                estado TEXT,
                confrontantes TEXT,
                vertex_names TEXT,
                status_processo TEXT,
                prazo_processo TEXT,
                responsavel_processo TEXT,
                area_m2 REAL,
                perimeter_m REAL
            );
        """)
        conn.commit()
        
        # Check and add columns dynamically if table already existed but without new columns
        cursor.execute("PRAGMA table_info(project_metadata);")
        existing_columns = [col[1] for col in cursor.fetchall()]
        new_cols = {
            "art": "TEXT",
            "interessado": "TEXT",
            "proprietario": "TEXT",
            "profissional": "TEXT",
            "crea": "TEXT",
            "codigo_credenciado": "TEXT",
            "municipio": "TEXT",
            "estado": "TEXT",
            "confrontantes": "TEXT",
            "vertex_names": "TEXT",
            "status_processo": "TEXT",
            "prazo_processo": "TEXT",
            "responsavel_processo": "TEXT",
            "area_m2": "REAL",
            "perimeter_m": "REAL"
        }
        for col_name, col_type in new_cols.items():
            if col_name not in existing_columns:
                cursor.execute(f"ALTER TABLE project_metadata ADD COLUMN {col_name} {col_type};")
        conn.commit()
        
        # Check if table is empty
        cursor.execute("SELECT COUNT(*) FROM project_metadata;")
        count = cursor.fetchone()[0]
        if count == 0:
            # Try to fetch default info from attributes table inside GeoPackage
            nome = "Lote Escolar"
            rotulo = os.path.splitext(file_name)[0]
            endereco = "Endereço Não Informado"
            
            # Find feature table name
            cursor.execute("SELECT table_name FROM gpkg_contents WHERE data_type='features';")
            feature_tables = cursor.fetchall()
            if feature_tables:
                table_name = feature_tables[0][0]
                # Query column names to find name and address
                cursor.execute(f'PRAGMA table_info("{table_name}");')
                columns = [col[1] for col in cursor.fetchall()]
                
                # Check for common attribute names (case-insensitive)
                name_col = None
                addr_col = None
                for col in columns:
                    col_lower = col.lower()
                    if 'nome' in col_lower or 'matric' in col_lower or 'proprietario' in col_lower:
                        name_col = col
                    if 'endereco' in col_lower or 'endereço' in col_lower or 'bairro' in col_lower:
                        addr_col = col
                        
                # Query first row
                query_cols = []
                if name_col: query_cols.append(name_col)
                if addr_col: query_cols.append(addr_col)
                
                if query_cols:
                    try:
                        cursor.execute(f"SELECT {', '.join([f'\"{c}\"' for c in query_cols])} FROM \"{table_name}\" LIMIT 1;")
                        row = cursor.fetchone()
                        if row:
                            if name_col and addr_col:
                                nome = str(row[0]) if row[0] else nome
                                endereco = str(row[1]) if row[1] else endereco
                            elif name_col:
                                nome = str(row[0]) if row[0] else nome
                            elif addr_col:
                                endereco = str(row[0]) if row[0] else endereco
                    except Exception as ex:
                        print(f"Error querying table {table_name}: {ex}")
            
            # Clean text (remove byte order marks or decode errors)
            nome = nome.encode('utf-8', 'ignore').decode('utf-8')
            endereco = endereco.encode('utf-8', 'ignore').decode('utf-8')
            
            # Calculate geometry area and perimeter from GeoPackage file
            area_m2 = 0.0
            perimeter_m = 0.0
            try:
                gdf_temp = gpd.read_file(gpkg_path)
                if not gdf_temp.empty:
                    original_crs = gdf_temp.crs
                    if original_crs and original_crs.is_projected:
                        area_m2 = float(gdf_temp.geometry.area.iloc[0])
                        perimeter_m = float(gdf_temp.geometry.length.iloc[0])
                    elif original_crs:
                        geom_gps = gdf_temp.geometry.iloc[0]
                        if geom_gps.geom_type == 'MultiPolygon':
                            poly_gps = list(geom_gps.geoms)[0]
                        else:
                            poly_gps = geom_gps
                        centroid = poly_gps.centroid
                        target_epsg_temp = get_utm_epsg_from_lonlat(centroid.x, centroid.y)
                        gdf_temp_utm = gdf_temp.to_crs(epsg=target_epsg_temp)
                        area_m2 = float(gdf_temp_utm.geometry.area.iloc[0])
                        perimeter_m = float(gdf_temp_utm.geometry.length.iloc[0])
            except Exception as e_geom:
                print(f"Error calculating area/perimeter for metadata default: {e_geom}")
            
            cursor.execute(
                "INSERT INTO project_metadata (nome, rotulo, endereco, art, interessado, proprietario, profissional, crea, codigo_credenciado, municipio, estado, confrontantes, vertex_names, status_processo, prazo_processo, responsavel_processo, area_m2, perimeter_m) VALUES (?, ?, ?, '', '', '', '', '', '', '', '', '[]', '[]', 'Novo', '', '', ?, ?);",
                (nome, rotulo, endereco, area_m2, perimeter_m)
            )
            conn.commit()
    except Exception as e:
        print(f"Error initializing metadata for {file_name}: {e}")
    finally:
        conn.close()

def sync_geometry_metrics(gpkg_path, area_m2, perimeter_m):
    """Atualiza área e perímetro na última linha de project_metadata.

    Como o handler get_geometry recalcula essas métricas a partir da geometria
    (sempre o valor "fresco"), mantemos a tabela de metadados sincronizada para
    que a listagem de projetos/processos não exiba valores defasados.
    """
    try:
        conn = get_db_connection(gpkg_path)
        cursor = conn.cursor()
        try:
            cursor.execute(
                "UPDATE project_metadata SET area_m2=?, perimeter_m=? "
                "WHERE id = (SELECT MAX(id) FROM project_metadata);",
                (area_m2, perimeter_m)
            )
            conn.commit()
        finally:
            conn.close()
    except Exception as e:
        print(f"Error syncing geometry metrics for {gpkg_path}: {e}")

def get_project_metadata(gpkg_path, file_name):
    """Reads metadata from GeoPackage."""
    initialize_metadata_table(gpkg_path, file_name)
    conn = get_db_connection(gpkg_path)
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT nome, rotulo, endereco, art, interessado, proprietario, profissional, crea, codigo_credenciado, municipio, estado, confrontantes, vertex_names, status_processo, prazo_processo, responsavel_processo, area_m2, perimeter_m FROM project_metadata ORDER BY id DESC LIMIT 1;")
        row = cursor.fetchone()
        if row:
            return {
                "nome": row[0] or "",
                "rotulo": row[1] or "",
                "endereco": row[2] or "",
                "art": row[3] or "",
                "interessado": row[4] or "",
                "proprietario": row[5] or "",
                "profissional": row[6] or "",
                "crea": row[7] or "",
                "codigo_credenciado": row[8] or "",
                "municipio": row[9] or "",
                "estado": row[10] or "",
                "confrontantes": row[11] or "[]",
                "vertex_names": row[12] or "[]",
                "status_processo": row[13] or "Novo",
                "prazo_processo": row[14] or "",
                "responsavel_processo": row[15] or "",
                "area_m2": row[16] or 0.0,
                "perimeter_m": row[17] or 0.0
            }
    except Exception as e:
        print(f"Error reading metadata from {file_name}: {e}")
    finally:
        conn.close()
    return {
        "nome": "Sem Nome", 
        "rotulo": os.path.splitext(file_name)[0], 
        "endereco": "Não Informado",
        "art": "",
        "interessado": "",
        "proprietario": "",
        "profissional": "",
        "crea": "",
        "codigo_credenciado": "",
        "municipio": "",
        "estado": "",
        "confrontantes": "[]",
        "vertex_names": "[]",
        "status_processo": "Novo",
        "prazo_processo": "",
        "responsavel_processo": "",
        "area_m2": 0.0,
        "perimeter_m": 0.0
    }

def get_utm_epsg_from_zone(zone, hemisphere):
    """Calcula o EPSG SIRGAS 2000 / UTM a partir do fuso e hemisfério fornecidos.

    No Brasil, os fusos UTM variam de 18S a 25S (hemisfério sul predominante),
    cujos códigos SIRGAS 2000 vão de 31978 a 31985. Para o hemisfério norte
    (extremo norte do Brasil), os fusos 18N a 22N correspondem a 31972 a 31976.
    Fora dessa faixa, faz fallback para WGS 84 UTM (32700+zone / 32600+zone).
    """
    if hemisphere == "S":
        return 31978 + (zone - 18) if 18 <= zone <= 25 else 32700 + zone
    else:
        return 31972 + (zone - 18) if 18 <= zone <= 22 else 32600 + zone

def get_utm_epsg_from_lonlat(lon, lat):
    """Calculates appropriate SIRGAS 2000 UTM EPSG code for Brazil based on Lat/Lon coordinates."""
    # UTM zone calculation
    zone = int((lon + 180) / 6) + 1
    hemisphere = "S" if lat < 0 else "N"
    return get_utm_epsg_from_zone(zone, hemisphere)

class PlanimetryRequestHandler(http.server.SimpleHTTPRequestHandler):
    
    def log_message(self, format, *args):
        # Silence default request logs to clean up output
        pass

    def end_headers(self):
        # Enable CORS and disable caching for development convenience
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        parsed_url = urllib.parse.urlparse(self.path)
        path = parsed_url.path
        query = urllib.parse.parse_qs(parsed_url.query)

        if path == "/api/list_files":
            self.handle_list_files()
        elif path == "/api/get_geometry":
            file_name = query.get('file', [None])[0]
            self.handle_get_geometry(file_name)
        else:
            # Serve static files from current directory
            super().do_GET()

    def do_POST(self):
        parsed_url = urllib.parse.urlparse(self.path)
        path = parsed_url.path

        if path == "/api/save_metadata":
            self.handle_save_metadata()
        elif path == "/api/create_project":
            self.handle_create_project()
        elif path == "/api/project_coordinates":
            self.handle_project_coordinates()
        elif path == "/api/delete_project":
            self.handle_delete_project()
        elif path == "/api/upload":
            self.handle_upload()
        else:
            self.send_error(404, "Not Found")

    def handle_list_files(self):
        try:
            files_list = []
            for file in os.listdir(VECTORS_DIR):
                if file.endswith('.gpkg'):
                    gpkg_path = os.path.join(VECTORS_DIR, file)
                    metadata = get_project_metadata(gpkg_path, file)
                    files_list.append({
                        "file_name": file,
                        "nome": metadata["nome"],
                        "rotulo": metadata["rotulo"],
                        "endereco": metadata["endereco"],
                        "art": metadata["art"],
                        "profissional": metadata["profissional"],
                        "status_processo": metadata["status_processo"],
                        "prazo_processo": metadata["prazo_processo"],
                        "responsavel_processo": metadata["responsavel_processo"],
                        "area_m2": metadata["area_m2"],
                        "perimeter_m": metadata["perimeter_m"],
                        "type": "GPKG"
                    })
            
            # Sort files by label/rotulo
            files_list = sorted(files_list, key=lambda x: x["rotulo"])
            
            response = json.dumps(files_list, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(response)))
            self.end_headers()
            self.wfile.write(response)
        except Exception as e:
            self.send_error_json(500, f"Error listing files: {str(e)}")

    def handle_get_geometry(self, file_name):
        if not file_name:
            self.send_error_json(400, "Missing file parameter")
            return

        file_path = os.path.join(VECTORS_DIR, file_name)
        if not os.path.exists(file_path):
            self.send_error_json(404, f"File {file_name} not found")
            return

        try:
            # Read file with GeoPandas
            gdf = gpd.read_file(file_path)
            
            if gdf.empty:
                self.send_error_json(400, "GeoPackage is empty")
                return

            original_crs = gdf.crs
            crs_name = original_crs.name if original_crs else "Sistema Desconhecido"
            
            # Check if CRS is projected (UTM). If not, we will need to project it
            is_projected = original_crs.is_projected if original_crs else False
            
            # Reproject to WGS 84 (GPS coordinates) for Leaflet Map
            gdf_gps = gdf.to_crs(epsg=4326)
            
            # Extract first geometry (we expect a single polygon or multipolygon representing the lot)
            geom_gps = gdf_gps.geometry.iloc[0]
            geom_orig = gdf.geometry.iloc[0]
            
            # We must resolve coordinates. In Case of MultiPolygon, take the main ring of the first polygon
            if geom_gps.geom_type == 'MultiPolygon':
                poly_gps = list(geom_gps.geoms)[0]
                poly_orig = list(geom_orig.geoms)[0]
            elif geom_gps.geom_type == 'Polygon':
                poly_gps = geom_gps
                poly_orig = geom_orig
            else:
                self.send_error_json(400, f"Unsupported geometry type: {geom_gps.geom_type}")
                return

            coords_gps = list(poly_gps.exterior.coords)
            coords_orig = list(poly_orig.exterior.coords)
            
            # Determine or verify UTM projection
            # Calculate average longitude and latitude to identify UTM zone
            lats = [c[1] for c in coords_gps]
            lons = [c[0] for c in coords_gps]
            lat_mean = sum(lats) / len(lats)
            lon_mean = sum(lons) / len(lons)
            
            utm_zone = int((lon_mean + 180) / 6) + 1
            utm_hemisphere = "S" if lat_mean < 0 else "N"
            
            target_epsg = get_utm_epsg_from_lonlat(lon_mean, lat_mean)
            
            # If the original file is already projected, use its coordinates directly
            # If not, project to local SIRGAS 2000 UTM to get accurate metric measurements
            if is_projected:
                coords_utm = coords_orig
                crs_name_display = crs_name
                # If original is projected, let's also find the UTM zone/epsg info
                try:
                    # Try to extract EPSG
                    crs_code = original_crs.to_epsg()
                    if crs_code:
                        target_epsg = crs_code
                except:
                    pass
            else:
                # Project the original geometry to local UTM
                gdf_utm = gdf.to_crs(epsg=target_epsg)
                geom_utm = gdf_utm.geometry.iloc[0]
                if geom_utm.geom_type == 'MultiPolygon':
                    poly_utm = list(geom_utm.geoms)[0]
                else:
                    poly_utm = geom_utm
                coords_utm = list(poly_utm.exterior.coords)
                crs_name_display = f"SIRGAS 2000 / UTM zone {utm_zone}{utm_hemisphere} (Projetado Automaticamente)"

            # Compute metric area and perimeter (always computed on local UTM projected data)
            # We can reproject to target_epsg to ensure correct calculation if the original has high deformation
            gdf_local_utm = gdf.to_crs(epsg=target_epsg)
            area_m2 = float(gdf_local_utm.geometry.area.iloc[0])
            perimeter_m = float(gdf_local_utm.geometry.length.iloc[0])

            # Sincroniza área/perímetro recalculados na tabela de metadados,
            # mantendo a listagem de projetos/processos consistente com a geometria.
            sync_geometry_metrics(file_path, area_m2, perimeter_m)

            # Extract metadata from SQLite database inside GeoPackage
            metadata = get_project_metadata(file_path, file_name)

            # Calculate Scale Factor (K) and Central Meridian
            cm = (utm_zone - 1) * 6 - 180 + 3
            # Convergence angle (approximate formula in radians: delta_lambda * sin(lat))
            delta_lon_rad = math.radians(lon_mean - cm)
            lat_rad = math.radians(lat_mean)
            convergence_rad = delta_lon_rad * math.sin(lat_rad)
            convergence_deg = math.degrees(convergence_rad)
            
            # Format convergence angle
            conv_sign = "-" if convergence_deg < 0 else "+"
            conv_abs = abs(convergence_deg)
            conv_d = int(conv_abs)
            conv_m_dec = (conv_abs - conv_d) * 60
            conv_m = int(conv_m_dec)
            conv_s = round((conv_m_dec - conv_m) * 60)
            if conv_s == 60:
                conv_s = 0
                conv_m += 1
            if conv_m == 60:
                conv_m = 0
                conv_d += 1
            convergence_str = f"{conv_sign}{conv_d:02d}° {conv_m:02d}' {conv_s:02d}\""

            # Calculate average Easting for Scale Factor K
            eastings = [c[0] for c in coords_utm]
            easting_mean = sum(eastings) / len(eastings)
            # Fator de escala (K) da projeção Transversa de Mercator (UTM), elipsoide GRS80 (SIRGAS 2000).
            # Série de potências: K = K0 * (1 + (1/2) * t² * (1 + e'²·cos²φ)),
            # com t = nu/N, nu = E - 500000 (distância ao meridiano central), N = grande normal.
            K0 = 0.9996                                  # fator de escala nominal no MC (UTM)
            a_grs80 = 6378137.0                          # semi-eixo maior (GRS80 / SIRGAS 2000)
            e2 = 0.006694380                             # primeira excentricidade ao quadrado
            e_prime_sq = 0.006739496742                  # segunda excentricidade ao quadrado
            phi = lat_rad                                # latitude média do perímetro (radianos)
            nu = easting_mean - 500000.0                 # distância ao meridiano central (m)
            N = a_grs80 / math.sqrt(1.0 - e2 * math.sin(phi) ** 2)  # grande normal da seção
            t = nu / N
            k_factor = K0 * (1.0 + 0.5 * t * t * (1.0 + e_prime_sq * math.cos(phi) ** 2))

            # Assemble response
            # Format vertices (removing the duplicate closing vertex for simplicity of table displaying)
            # Note: coords_gps and coords_utm have the same index mapping.
            # We keep the vertices separate but index-aligned.
            vertices = []
            num_vertices = len(coords_gps) - 1 # Omit the closing duplicate point
            for i in range(num_vertices):
                vertices.append({
                    "id": i + 1,
                    "lng": coords_gps[i][0],
                    "lat": coords_gps[i][1],
                    "e": coords_utm[i][0],
                    "n": coords_utm[i][1]
                })

            response_data = {
                "file_name": file_name,
                "nome": metadata["nome"],
                "rotulo": metadata["rotulo"],
                "endereco": metadata["endereco"],
                "art": metadata["art"],
                "interessado": metadata["interessado"],
                "proprietario": metadata["proprietario"],
                "profissional": metadata["profissional"],
                "crea": metadata["crea"],
                "codigo_credenciado": metadata["codigo_credenciado"],
                "municipio": metadata["municipio"],
                "estado": metadata["estado"],
                "confrontantes": metadata["confrontantes"],
                "vertex_names": metadata["vertex_names"],
                "status_processo": metadata.get("status_processo", "Novo"),
                "prazo_processo": metadata.get("prazo_processo", ""),
                "responsavel_processo": metadata.get("responsavel_processo", ""),
                "crs_original": crs_name,
                "crs_display": crs_name_display,
                "is_projected": is_projected,
                "utm_zone": f"{utm_zone}{utm_hemisphere}",
                "utm_central_meridian": cm,
                "convergence": convergence_str,
                "convergence_deg": round(convergence_deg, 6),
                "scale_factor": round(k_factor, 7),
                "area_m2": area_m2,
                "area_ha": area_m2 / 10000.0,
                "perimeter_m": perimeter_m,
                "vertices": vertices
            }

            response = json.dumps(response_data, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(response)))
            self.end_headers()
            self.wfile.write(response)

        except Exception as e:
            self.send_error_json(500, f"Error reading geometry: {str(e)}")

    def handle_save_metadata(self):
        try:
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length).decode('utf-8')
            data = json.loads(post_data)

            file_name = data.get('file_name')
            nome = data.get('nome')
            rotulo = data.get('rotulo')
            endereco = data.get('endereco')
            art = data.get('art', '')
            interessado = data.get('interessado', '')
            proprietario = data.get('proprietario', '')
            profissional = data.get('profissional', '')
            crea = data.get('crea', '')
            codigo_credenciado = data.get('codigo_credenciado', '')
            municipio = data.get('municipio', '')
            estado = data.get('estado', '')
            confrontantes = data.get('confrontantes', '[]')
            vertex_names = data.get('vertex_names', '[]')
            status_processo = data.get('status_processo', 'Novo')
            prazo_processo = data.get('prazo_processo', '')
            responsavel_processo = data.get('responsavel_processo', '')
            area_m2 = data.get('area_m2')
            perimeter_m = data.get('perimeter_m')

            if not file_name:
                self.send_error_json(400, "Missing file_name parameter")
                return

            gpkg_path = os.path.join(VECTORS_DIR, file_name)
            if not os.path.exists(gpkg_path):
                self.send_error_json(404, f"File {file_name} not found")
                return

            # Garantir inicialização de tabelas e colunas no SQLite antes de gravar
            initialize_metadata_table(gpkg_path, file_name)

            # Update database
            conn = get_db_connection(gpkg_path)
            cursor = conn.cursor()
            try:
                # Update existing row or insert new one
                if area_m2 is not None and perimeter_m is not None:
                    cursor.execute("""
                        UPDATE project_metadata 
                        SET nome=?, rotulo=?, endereco=?, art=?, interessado=?, proprietario=?, profissional=?, crea=?, codigo_credenciado=?, municipio=?, estado=?, confrontantes=?, vertex_names=?, status_processo=?, prazo_processo=?, responsavel_processo=?, area_m2=?, perimeter_m=? 
                        WHERE id = (SELECT MAX(id) FROM project_metadata);
                    """, (nome, rotulo, endereco, art, interessado, proprietario, profissional, crea, codigo_credenciado, municipio, estado, confrontantes, vertex_names, status_processo, prazo_processo, responsavel_processo, area_m2, perimeter_m))
                else:
                    cursor.execute("""
                        UPDATE project_metadata 
                        SET nome=?, rotulo=?, endereco=?, art=?, interessado=?, proprietario=?, profissional=?, crea=?, codigo_credenciado=?, municipio=?, estado=?, confrontantes=?, vertex_names=?, status_processo=?, prazo_processo=?, responsavel_processo=? 
                        WHERE id = (SELECT MAX(id) FROM project_metadata);
                    """, (nome, rotulo, endereco, art, interessado, proprietario, profissional, crea, codigo_credenciado, municipio, estado, confrontantes, vertex_names, status_processo, prazo_processo, responsavel_processo))
                
                if cursor.rowcount == 0:
                    if area_m2 is not None and perimeter_m is not None:
                        cursor.execute("""
                            INSERT INTO project_metadata (nome, rotulo, endereco, art, interessado, proprietario, profissional, crea, codigo_credenciado, municipio, estado, confrontantes, vertex_names, status_processo, prazo_processo, responsavel_processo, area_m2, perimeter_m) 
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                        """, (nome, rotulo, endereco, art, interessado, proprietario, profissional, crea, codigo_credenciado, municipio, estado, confrontantes, vertex_names, status_processo, prazo_processo, responsavel_processo, area_m2, perimeter_m))
                    else:
                        cursor.execute("""
                            INSERT INTO project_metadata (nome, rotulo, endereco, art, interessado, proprietario, profissional, crea, codigo_credenciado, municipio, estado, confrontantes, vertex_names, status_processo, prazo_processo, responsavel_processo, area_m2, perimeter_m) 
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.0, 0.0);
                        """, (nome, rotulo, endereco, art, interessado, proprietario, profissional, crea, codigo_credenciado, municipio, estado, confrontantes, vertex_names, status_processo, prazo_processo, responsavel_processo))
                conn.commit()
            except Exception as e:
                print(f"Error updating project_metadata: {e}")
                self.send_error_json(500, f"Error saving metadata: {str(e)}")
                return
            finally:
                conn.close()

            # If the label has changed, we might want to rename the file as well to keep organization
            # Clean label to be safe for filenames
            safe_label = "".join([c for c in rotulo if c.isalnum() or c in (' ', '_', '-')]).strip()
            new_file_name = f"{safe_label}.gpkg"
            
            if new_file_name != file_name:
                new_path = os.path.join(VECTORS_DIR, new_file_name)
                # Ensure we don't overwrite another file
                if not os.path.exists(new_path):
                    try:
                        # Faz checkpoint do WAL antes de mover, garantindo que os
                        # dados gravados sejam incorporados ao .gpkg e evitando
                        # arquivos sidecar (-wal/-shm) órfãos no diretório.
                        try:
                            wal_conn = get_db_connection(gpkg_path)
                            try:
                                wal_conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
                            finally:
                                wal_conn.close()
                        except Exception:
                            pass  # checkpoint é best-effort; segue com a renomeação

                        shutil.move(gpkg_path, new_path)
                        file_name = new_file_name

                        # Remove sidecars WAL/SHM/JOURNAL do nome antigo, se restaram
                        for ext in ('-wal', '-shm', '-journal'):
                            sidecar = gpkg_path + ext
                            if os.path.exists(sidecar):
                                try:
                                    os.remove(sidecar)
                                except Exception:
                                    pass
                    except Exception as rename_err:
                        print(f"Warning: Could not rename file {file_name} to {new_file_name} due to locking: {rename_err}")

            response = json.dumps({"status": "success", "file_name": file_name}, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(response)))
            self.end_headers()
            self.wfile.write(response)

        except Exception as e:
            self.send_error_json(500, f"Error parsing/saving metadata: {str(e)}")

    def handle_delete_project(self):
        try:
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length).decode('utf-8')
            data = json.loads(post_data)

            file_name = data.get('file_name')
            if not file_name:
                self.send_error_json(400, "Missing file_name parameter")
                return

            # Clean filename to avoid directory traversal
            file_name = os.path.basename(file_name)
            file_path = os.path.join(VECTORS_DIR, file_name)

            if not os.path.exists(file_path):
                self.send_error_json(404, f"File {file_name} not found")
                return

            # Delete the GeoPackage file
            os.remove(file_path)
            
            # Delete any sidecar files if they exist
            for ext in ['-journal', '-wal', '-shm']:
                sidecar = file_path + ext
                if os.path.exists(sidecar):
                    try:
                        os.remove(sidecar)
                    except Exception:
                        pass

            response = json.dumps({"status": "success", "message": f"Project {file_name} deleted successfully"}, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(response)))
            self.end_headers()
            self.wfile.write(response)

        except Exception as e:
            self.send_error_json(500, f"Error deleting project: {str(e)}")

    def handle_project_coordinates(self):
        try:
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length)
            req = json.loads(post_data.decode('utf-8'))
            
            coord_type = req.get('coordinate_type', 'UTM') # 'UTM' ou 'GEO'
            utm_zone = int(req.get('utm_zone', 21))
            utm_hemisphere = req.get('utm_hemisphere', 'S')
            raw_vertices = req.get('vertices', [])
            
            if len(raw_vertices) < 3:
                return self.send_error_json(400, "Forneça pelo menos 3 vértices para projetar a planimetria.")
                
            # Identifica coordenadas
            coords_in = []
            names_in = []
            confrontantes_in = []
            for v in raw_vertices:
                names_in.append(v.get('name', ''))
                coords_in.append((float(v.get('x', 0)), float(v.get('y', 0))))
                confrontantes_in.append(v.get('confrontante', ''))
                
            # Fecha o polígono duplicando o primeiro ponto na Shapely
            points_poly = coords_in + [coords_in[0]]
            poly_in = Polygon(points_poly)
            
            if coord_type == 'UTM':
                # Usa a zona UTM fornecida diretamente pelo usuário
                epsg_source = get_utm_epsg_from_zone(utm_zone, utm_hemisphere)
                
                gdf_utm = gpd.GeoDataFrame(index=[0], crs=f"EPSG:{epsg_source}", geometry=[poly_in])
                
                # Reprojeta para Lat/Lng WGS84 para visualização no Leaflet
                gdf_gps = gdf_utm.to_crs(epsg=4326)
                poly_gps = gdf_gps.geometry.iloc[0]
                
                # Extrai coordenadas gps
                coords_gps = list(poly_gps.exterior.coords)[:-1]
                
                # O fuso de destino e origem são o mesmo digitado
                epsg_target = epsg_source
                gdf_target_utm = gdf_utm
                poly_target_utm = poly_in
                coords_utm = list(poly_target_utm.exterior.coords)[:-1]
                
                # Calcula centroide
                centroid_gps = poly_gps.centroid
                lon_mean = centroid_gps.x
                lat_mean = centroid_gps.y
            else:
                # O usuário passou coordenadas geográficas (Lat/Lng)
                # x = Longitude, y = Latitude
                gdf_gps = gpd.GeoDataFrame(index=[0], crs="EPSG:4326", geometry=[poly_in])
                poly_gps = poly_in
                
                centroid_gps = poly_gps.centroid
                lon_mean = centroid_gps.x
                lat_mean = centroid_gps.y
                
                # Determina UTM local
                utm_zone = int((lon_mean + 180) / 6) + 1
                utm_hemisphere = "S" if lat_mean < 0 else "N"
                target_epsg = get_utm_epsg_from_lonlat(lon_mean, lat_mean)
                
                gdf_target_utm = gdf_gps.to_crs(epsg=target_epsg)
                poly_utm = gdf_target_utm.geometry.iloc[0]
                
                coords_gps = coords_in
                coords_utm = list(poly_utm.exterior.coords)[:-1]
                
            # Calcula área e perímetro no CRS UTM de destino
            area_m2 = float(gdf_target_utm.geometry.area.iloc[0])
            area_ha = area_m2 / 10000.0
            perimeter_m = float(gdf_target_utm.geometry.length.iloc[0])
            
            # Parametros geodésicos
            cm = (utm_zone - 1) * 6 - 180 + 3
            delta_lon_rad = math.radians(lon_mean - cm)
            lat_rad = math.radians(lat_mean)
            convergence_rad = delta_lon_rad * math.sin(lat_rad)
            convergence_deg = math.degrees(convergence_rad)
            
            # Format convergence angle
            conv_sign = "-" if convergence_deg < 0 else "+"
            conv_abs = abs(convergence_deg)
            conv_d = int(conv_abs)
            conv_m_dec = (conv_abs - conv_d) * 60
            conv_m = int(conv_m_dec)
            conv_s = round((conv_m_dec - conv_m) * 60)
            if conv_s == 60:
                conv_s = 0
                conv_m += 1
            if conv_m == 60:
                conv_m = 0
                conv_d += 1
            convergence_str = f"{conv_sign}{conv_d:02d}° {conv_m:02d}' {conv_s:02d}\""
            
            # K fator
            easting_mean = sum(c[0] for c in coords_utm) / len(coords_utm)
            K0 = 0.9996
            a_grs80 = 6378137.0
            e2 = 0.006694380
            e_prime_sq = 0.006739496742
            phi = lat_rad
            nu = easting_mean - 500000.0
            N = a_grs80 / math.sqrt(1.0 - e2 * math.sin(phi) ** 2)
            t = nu / N
            k_factor = K0 * (1.0 + 0.5 * t * t * (1.0 + e_prime_sq * math.cos(phi) ** 2))
            
            # Constrói array de vértices
            response_vertices = []
            for i in range(len(coords_gps)):
                response_vertices.append({
                    "id": i + 1,
                    "name": names_in[i] if names_in[i] else f"{i+1}",
                    "lat": coords_gps[i][1],
                    "lng": coords_gps[i][0],
                    "e": coords_utm[i][0],
                    "n": coords_utm[i][1]
                })
                
            res_data = {
                "status": "success",
                "nome": req.get("nome", "Lote Inserido Manualmente"),
                "rotulo": req.get("rotulo", "LOTE-M"),
                "endereco": req.get("endereco", "Não Informado"),
                "area_m2": area_m2,
                "area_ha": area_ha,
                "perimeter_m": perimeter_m,
                "vertices": response_vertices,
                "center": [lat_mean, lon_mean],
                "crs_display": f"SIRGAS 2000 / UTM zone {utm_zone}{utm_hemisphere}" if coord_type == 'UTM' else "WGS 84 (Geográficas)",
                "utm_zone": f"{utm_zone}{utm_hemisphere}",
                "utm_central_meridian": cm,
                "scale_factor": k_factor,
                "convergence": convergence_str,
                "convergence_deg": round(convergence_deg, 6),
                "confrontantes": json.dumps(confrontantes_in),
                "vertex_names": json.dumps(names_in)
            }
            
            response = json.dumps(res_data, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(response)))
            self.end_headers()
            self.wfile.write(response)
            
        except Exception as e:
            self.send_error_json(500, f"Erro ao projetar coordenadas: {str(e)}")

    def handle_create_project(self):
        try:
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length).decode('utf-8')
            data = json.loads(post_data)

            nome = data.get('nome', 'Novo Imóvel Escolar')
            rotulo = data.get('rotulo', 'NE-001')
            endereco = data.get('endereco', 'Não Informado')
            coords = data.get('coords') # List of {lat, lng}

            if not coords or len(coords) < 3:
                self.send_error_json(400, "At least 3 coordinates are required to form a polygon")
                return

            # Clean label for file name
            safe_label = "".join([c for c in rotulo if c.isalnum() or c in (' ', '_', '-')]).strip()
            gpkg_file_name = f"{safe_label}.gpkg"
            gpkg_path = os.path.join(VECTORS_DIR, gpkg_file_name)

            # Form Polygon in Lat/Lon
            # Lat/Lon is represented as Lon, Lat in Shape/GeoPandas
            coords_xy = [(pt['lng'], pt['lat']) for pt in coords]
            # Ensure the polygon is closed (first and last coordinates must be equal)
            if coords_xy[0] != coords_xy[-1]:
                coords_xy.append(coords_xy[0])
            
            poly_geom = Polygon(coords_xy)
            
            # Create GeoDataFrame in geographic coordinates EPSG:4326
            gdf_gps = gpd.GeoDataFrame(
                {"geometry": [poly_geom]}, 
                crs="EPSG:4326"
            )
            
            # Determine appropriate local UTM CRS
            # Calculate centroids
            centroid = poly_geom.centroid
            lon_c, lat_c = centroid.x, centroid.y
            
            target_epsg_req = data.get('utm_zone')
            if target_epsg_req:
                utm_zone = int(target_epsg_req)
                utm_hemisphere = "S" if lat_c < 0 else "N"
                target_epsg = get_utm_epsg_from_zone(utm_zone, utm_hemisphere)
            else:
                target_epsg = get_utm_epsg_from_lonlat(lon_c, lat_c)
            
            # Convert to target UTM CRS
            gdf_utm = gdf_gps.to_crs(epsg=target_epsg)
            
            # Write to GeoPackage
            gdf_utm.to_file(gpkg_path, driver="GPKG")
            
            # Inicializa (e migra) a tabela de metadados completa no SQLite do GeoPackage,
            # depois insere a primeira linha com os dados básicos do novo projeto.
            initialize_metadata_table(gpkg_path, gpkg_file_name)
            conn = get_db_connection(gpkg_path)
            cursor = conn.cursor()
            try:
                area_m2 = float(gdf_utm.geometry.area.iloc[0])
                perimeter_m = float(gdf_utm.geometry.length.iloc[0])
                cursor.execute(
                    "INSERT INTO project_metadata (nome, rotulo, endereco, art, interessado, proprietario, profissional, crea, codigo_credenciado, municipio, estado, confrontantes, vertex_names, status_processo, prazo_processo, responsavel_processo, area_m2, perimeter_m) VALUES (?, ?, ?, '', '', '', '', '', '', '', '', '[]', '[]', 'Novo', '', '', ?, ?);",
                    (nome, rotulo, endereco, area_m2, perimeter_m)
                )
                conn.commit()
            except Exception as e:
                print(f"Error writing metadata: {e}")
            finally:
                conn.close()

            response = json.dumps({"status": "success", "file_name": gpkg_file_name}, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(response)))
            self.end_headers()
            self.wfile.write(response)

        except Exception as e:
            self.send_error_json(500, f"Error creating project: {str(e)}")

    def handle_upload(self):
        temp_path = None
        extract_dir = None
        try:
            file_name = self.headers.get('X-File-Name')
            content_length = int(self.headers['Content-Length'])
            
            if not file_name:
                self.send_error_json(400, "Missing X-File-Name header")
                return

            # Evita path traversal: usa apenas o nome base do arquivo
            file_name = os.path.basename(file_name)

            # Read raw body
            file_data = self.rfile.read(content_length)

            # Temp storage to inspect — nome único evita colisões entre uploads simultâneos
            temp_path = os.path.join(VECTORS_DIR, f"temp_{int(time.time() * 1000)}_{file_name}")
            with open(temp_path, 'wb') as f:
                f.write(file_data)

            target_gpkg_name = None

            if file_name.endswith('.gpkg'):
                # Valida o GeoPackage ANTES de gravar definitivamente.
                # Assim rejeitamos arquivos inválidos sem deixar lixo na biblioteca.
                try:
                    test_gdf = gpd.read_file(temp_path)
                    if test_gdf.empty:
                        raise ValueError("GeoPackage sem geometrias")
                except Exception as ve:
                    self.send_error_json(400, f"GeoPackage inválido ou corrompido: {ve}")
                    return

                final_gpkg_name = file_name
                final_path = os.path.join(VECTORS_DIR, final_gpkg_name)
                # Tentativa de substituição robusta no Windows: se o arquivo destino estiver
                # em uso (WinError 32), gravamos via nome alternativo e avisamos o usuário.
                try:
                    if os.path.exists(final_path):
                        os.remove(final_path)
                    shutil.move(temp_path, final_path)
                    temp_path = None  # já movido, não limpar depois
                except PermissionError:
                    # Arquivo destino bloqueado (aberto em outra app): usa nome com sufixo único
                    base, ext = os.path.splitext(final_gpkg_name)
                    alt_name = f"{base}_{int(time.time())}{ext}"
                    alt_path = os.path.join(VECTORS_DIR, alt_name)
                    shutil.move(temp_path, alt_path)
                    temp_path = None
                    final_gpkg_name = alt_name
                    final_path = alt_path
                target_gpkg_name = final_gpkg_name
                # Initialize metadata
                initialize_metadata_table(final_path, final_gpkg_name)

            elif file_name.endswith('.zip'):
                # Extract ZIP contents
                extract_dir = os.path.join(VECTORS_DIR, f"temp_extract_{int(time.time())}")
                if os.path.exists(extract_dir):
                    shutil.rmtree(extract_dir)
                os.makedirs(extract_dir)

                with zipfile.ZipFile(temp_path, 'r') as zip_ref:
                    zip_ref.extractall(extract_dir)

                # Search for .shp file
                shp_file = None
                for root, dirs, files in os.walk(extract_dir):
                    for file in files:
                        if file.endswith('.shp'):
                            shp_file = os.path.join(root, file)
                            break
                    if shp_file:
                        break

                if not shp_file:
                    self.send_error_json(400, "Nenhum Shapefile (.shp) encontrado no ZIP.")
                    return

                # Read Shapefile
                gdf = gpd.read_file(shp_file)
                if gdf.empty:
                    self.send_error_json(400, "Shapefile sem geometrias.")
                    return
                
                # Create final GeoPackage name
                base_name = os.path.splitext(file_name)[0]
                final_gpkg_name = f"{base_name}.gpkg"
                final_path = os.path.join(VECTORS_DIR, final_gpkg_name)

                # Convert and save as GPKG
                gdf.to_file(final_path, driver="GPKG")
                target_gpkg_name = final_gpkg_name

                # Initialize metadata
                initialize_metadata_table(final_path, final_gpkg_name)
            else:
                self.send_error_json(400, "Formato não suportado. Envie .gpkg ou .zip (Shapefile).")
                return

            response = json.dumps({"status": "success", "file_name": target_gpkg_name}, ensure_ascii=False).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(response)))
            self.end_headers()
            self.wfile.write(response)

        except Exception as e:
            self.send_error_json(500, f"Erro ao importar/processar arquivo: {str(e)}")
        finally:
            # Limpeza garantida de arquivos temporários, mesmo em caso de erro
            if temp_path and os.path.exists(temp_path):
                try:
                    os.remove(temp_path)
                except Exception:
                    pass
            if extract_dir and os.path.exists(extract_dir):
                try:
                    shutil.rmtree(extract_dir, ignore_errors=True)
                except Exception:
                    pass

    def send_error_json(self, status_code, message):
        response_data = {"status": "error", "message": message}
        response = json.dumps(response_data, ensure_ascii=False).encode('utf-8')
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(response)))
        self.end_headers()
        self.wfile.write(response)

def run():
    # Changes directory to the location of this script to correctly serve frontend files
    os.chdir(os.path.dirname(os.path.abspath(__file__)))

    server_address = ('', PORT)
    # IMPORTANTE: No Windows, allow_reuse_address = True (SO_REUSEADDR) permite que VÁRIOS
    # processos bind na mesma porta, fazendo os requests se dividirem entre instâncias e
    # causando "erro de rede" intermitente no navegador. Por isso deixamos False e tratamos
    # manualmente: se a porta já estiver ocupada, avisamos e encerramos em vez de duplicar.
    socketserver.TCPServer.allow_reuse_address = False
    try:
        httpd = socketserver.ThreadingTCPServer(server_address, PlanimetryRequestHandler)
    except OSError as e:
        print(f"ERRO: nao foi possível usar a porta {PORT}.")
        print(f"       Detalhe: {e}")
        print(f"       Ja existe uma instancia do servidor rodando?")
        print(f"       Encerre-a (ou defina GEOPORT=outra_porta) e tente novamente.")
        return

    with httpd:
        print(f"--- GeoEscola Planimetria Server Running on Port {PORT} ---")
        print(f"Open: http://localhost:{PORT}")
        print(f"VETORES (GEODATA_DIR): {VECTORS_DIR}")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server.")

if __name__ == '__main__':
    run()
