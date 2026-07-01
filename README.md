# Projeto Planimétrico — SEMED

Plataforma técnica WebGIS para **vetorização espacial de lotes escolares**, cálculo
automatizado de divisas, geração de memoriais descritivos e homologação territorial
das escolas municipais. Desenvolvida para a **Secretaria Municipal de Educação (SEMED)**.

![Versão](https://img.shields.io/badge/versão-2.0--SEMED-e83e8c)
![Stack](https://img.shields.io/badge/stack-Python%20%7C%20Leaflet%20%7C%20SQLite-blue)

---

## 🎯 Funcionalidades

- **WebGIS Mapeador** — vetorização interativa de lotes no mapa (Leaflet), com bases
  Google Satélite, ESRI e OpenStreetMap.
- **Cálculo Planimétrico Automático** — azimutes, distâncias, área e perímetro no
  plano de projeção UTM (Datum SIRGAS 2000).
- **Memorial Descritivo Automático** — geração do texto do memorial em tempo real,
  com artigo definido concordando em gênero com o confrontante (`com o`/`com a`).
- **Gestão de Processos** — controle de regularização fundiária (status, prazos, RT).
- **Dashboard Estatístico** — KPIs e gráficos (ECharts) da rede escolar.
- **Exportações** — PDF (Relatório Técnico), Planta A4 vetorial, CSV, DXF (CAD) e KML.
- **Armazenamento** — cada lote é salvo como GeoPackage (`.gpkg`) com metadados.

---

## 🛠️ Stack Tecnológica

| Camada | Tecnologia |
|--------|-----------|
| Backend | Python + `http.server`, **GeoPandas**, **Shapely**, **PyProj**, SQLite |
| Frontend | HTML/CSS/JS puros (SPA), **Leaflet.js**, **ECharts** |
| Documentos | **jsPDF** + **html2canvas** (PDF/Planta A4) |
| Dados | GeoPackage (`.gpkg`) — formato OGC |

---

## 🚀 Instalação e Uso

### Pré-requisitos
- Python **3.9+**
- Pip

### Passo a passo
```bash
# 1. Instale as dependências
pip install -r requirements.txt

# 2. (Opcional) coloque seus GeoPackages (.gpkg) na pasta "01 VETORES/"

# 3. Inicie o servidor
python app.py
```

No **Windows**, basta dar um duplo clique em **`iniciar.bat`** — ele sobe o servidor
e abre o navegador automaticamente em `http://localhost:8000`.

> Para usar outra porta, defina a variável `GEOPORT`:
> ```bash
> set GEOPORT=8080 && python app.py
> ```

---

## 📁 Estrutura do Projeto

```
.
├── app.py                  # Backend Python (API + servidor HTTP)
├── index.html              # SPA principal
├── script.js               # Lógica do frontend (mapa, cálculos, exportações)
├── style.css               # Estilos (inclui regras de impressão A4)
├── iniciar.bat             # Iniciador Windows
├── requirements.txt        # Dependências Python
├── leaflet/                # Leaflet.js (local)
├── 01 VETORES/             # GeoPackages (.gpkg) — dados de trabalho (gitignored)
└── Skill - do projeto/     # Documentação técnica do projeto
```

> Os arquivos `.gpkg` da pasta `01 VETORES/` são **dados de trabalho** e são ignorados
> pelo Git. O caminho pode ser sobrescrito pela variável de ambiente `GEODATA_DIR`.

---

## 📐 Notas Técnicas

- **Datum:** SIRGAS 2000 (sistema geodésico oficial brasileiro).
- **Projeção:** UTM, com fuso e EPSG calculados automaticamente pela localização.
- **Convergência meridiana** e **fator de escala K** calculados via séries de Mercator.
- **Sentido de cálculo:** horário (CW) ou anti-horário (CCW), configurável.

---

## 📄 Licença

Projeto interno da Secretaria Municipal de Educação (SEMED).
