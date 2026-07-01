/* ==========================================================================
   GEOSCOLA PLANIMETRIA - LÓGICA DO CLIENTE (JS)
   ========================================================================== */

// ESTADO GLOBAL DA APLICAÇÃO
const state = {
    projects: [],
    currentProject: null,
    demoMode: false,       // Indica se a aplicação está rodando em modo mock (offline)
    
    // Configurações Planimétricas
    startIndex: 0,         // Índice do vértice de partida (0 a N-1)
    direction: "CW",       // CW = Horário, CCW = Anti-horário
    confrontantes: [],     // Array de strings contendo confrontantes por trecho
    customVertexNames: [], // Nomes de vértices customizados digitados pelo usuário
    segments: [],          // Segmentos planimétricos calculados atualmente
    
    // Modo de Vetorização / Desenho
    isDrawing: false,
    drawPoints: [],        // Coordenadas geográficas desenhadas [{lat, lng}]
    drawMarkers: [],       // Objetos L.marker criados no desenho
    drawPolyline: null,    // Linha conectando os pontos desenhados
    
    // Map objects
    map: null,
    layers: {
        osm: null,
        hybrid: null,
        polygon: null,
        verticesGroup: null
    }
};

// FORMATADORES NATIVOS PADRÃO BRASILEIRO (pt-BR)
const formatter = {
    // 2 casas decimais para coordenadas UTM, distâncias e perímetro (1.234,56)
    metric: new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    
    // 2 casas decimais para área em metros quadrados (1.234,56)
    area: new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    
    // 4 casas decimais para área em hectares (0,4928)
    ha: new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 }),
    
    // 8 casas decimais para graus decimais de Latitude/Longitude (-3,02116230)
    geo: new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 8, maximumFractionDigits: 8 })
};

// INICIALIZAÇÃO DA PÁGINA
document.addEventListener("DOMContentLoaded", () => {
    initMap();
    initUIEvents();
    initMainNavigation();
    
    // Se aberta via file://, as chamadas fetch falham — ativa o modo demonstrativo local de forma transparente
    if (location.protocol === 'file:') {
        console.warn("Aviso: A página foi aberta como arquivo local. Ativando o Modo Demonstrativo (Mock Data).");
        activateDemoMode();
        return;
    }
    
    loadProjectsList();
});

// Exibe um erro fatal em destaque substituindo o carregamento normal da aplicação.
function showFatalError(titulo, solucao, detalhe) {
    // Evita duplicar o aviso se a função for chamada mais de uma vez
    if (document.getElementById("fatal-error-box")) return;
    const box = document.createElement("div");
    box.id = "fatal-error-box";
    box.style.cssText = "position:fixed;inset:0;background:#0d1117;color:#f0f6fc;z-index:9999;" +
        "display:flex;align-items:center;justify-content:center;font-family:Inter,sans-serif;padding:24px;";
    box.innerHTML = `
        <div style="max-width:560px;background:#161b22;border:1px solid #f85149;border-radius:12px;padding:32px;box-shadow:0 8px 32px rgba(0,0,0,0.6);">
            <div style="font-size:42px;margin-bottom:12px;">⚠️</div>
            <h2 style="margin:0 0 8px;font-family:Outfit,sans-serif;color:#ff7b72;">${titulo}</h2>
            <p style="margin:0 0 16px;line-height:1.6;color:#c9d1d9;">${detalhe}</p>
            <div style="background:#0d1117;border-radius:8px;padding:16px;border-left:3px solid #58a6ff;">
                <div style="font-size:12px;color:#8b949e;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.5px;">Como resolver</div>
                <div style="font-size:14px;line-height:1.6;">${solucao}</div>
            </div>
            <p style="margin:16px 0 0;font-size:12px;color:#8b949e;">
                Se o servidor já estiver rodando, acesse:
                <a href="http://localhost:8000" style="color:#58a6ff;">http://localhost:8000</a>
            </p>
        </div>
    `;
    document.body.appendChild(box);
}

// 1. INICIALIZAÇÃO DO MAPA LEAFLET
function initMap() {
    // Camadas de Mapa Base
    state.layers.osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    });

    state.layers.googleSat = L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
        maxZoom: 22,
        attribution: '&copy; Google Maps'
    });

    state.layers.esriSat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
    });

    // Camada transparente de sobreposição para Rótulos (Google)
    state.layers.googleLabels = L.tileLayer('https://mt1.google.com/vt/lyrs=h&x={x}&y={y}&z={z}', {
        maxZoom: 22,
        attribution: '&copy; Google Maps'
    });

    // Instancia mapa centrado em Brasília por padrão
    state.map = L.map('map', {
        center: [-15.7801, -47.9292],
        zoom: 4,
        layers: [state.layers.googleSat, state.layers.googleLabels], // Inicia no Google Satélite Puro + Rótulos por padrão
        zoomControl: false
    });

    // Posiciona o controle de zoom no canto superior direito (liberando a esquerda para os metadados)
    L.control.zoom({ position: 'topright' }).addTo(state.map);

    // Grupos de camadas para o Lote
    state.layers.verticesGroup = L.layerGroup().addTo(state.map);

    // Evento de clique no mapa para o modo de vetorização
    state.map.on('click', handleMapClick);
}

// 2. CONFIGURAÇÃO DE EVENTOS DE INTERFACE
function initUIEvents() {
    // Alternância do Mapa Base pelo Seletor do Cabeçalho
    const basemapSelect = document.getElementById("basemap-select");
    const toggleLabelsCheckbox = document.getElementById("toggle-labels-checkbox");

    function updateMapLayers() {
        const basemapVal = basemapSelect.value;
        const showLabels = toggleLabelsCheckbox.checked;

        // 1. Remove todas as camadas base possíveis
        state.map.removeLayer(state.layers.osm);
        state.map.removeLayer(state.layers.googleSat);
        state.map.removeLayer(state.layers.esriSat);

        // 2. Adiciona a camada base selecionada
        if (basemapVal === "googleSat") {
            state.map.addLayer(state.layers.googleSat);
        } else if (basemapVal === "esriSat") {
            state.map.addLayer(state.layers.esriSat);
        } else if (basemapVal === "osm") {
            state.map.addLayer(state.layers.osm);
        }

        // 3. Adiciona a sobreposição de rótulos no topo se ativo
        state.map.removeLayer(state.layers.googleLabels);
        if (showLabels) {
            state.map.addLayer(state.layers.googleLabels);
        }
    }

    basemapSelect.addEventListener("change", updateMapLayers);
    toggleLabelsCheckbox.addEventListener("change", updateMapLayers);

    // Recolhimento da Barra Lateral Esquerda
    const sidebar = document.getElementById("sidebar");
    const toggleSidebarBtn = document.getElementById("toggle-sidebar-btn");
    const sidebarToggleIcon = document.getElementById("sidebar-toggle-icon");
    
    toggleSidebarBtn.addEventListener("click", () => {
        sidebar.classList.toggle("collapsed");
        if (sidebar.classList.contains("collapsed")) {
            sidebarToggleIcon.className = "fa-solid fa-chevron-right";
            toggleSidebarBtn.title = "Expandir Painel";
        } else {
            sidebarToggleIcon.className = "fa-solid fa-chevron-left";
            toggleSidebarBtn.title = "Recolher Painel";
        }
        // Avisa o Leaflet que a tela mudou de tamanho
        setTimeout(() => state.map.invalidateSize(), 300);
    });

    // Recolhimento do Painel Inferior
    const bottomPanel = document.getElementById("bottom-panel");
    const toggleBottomBtn = document.getElementById("toggle-bottom-btn");
    const bottomToggleIcon = document.getElementById("bottom-toggle-icon");
    
    toggleBottomBtn.addEventListener("click", () => {
        bottomPanel.classList.toggle("collapsed");
        if (bottomPanel.classList.contains("collapsed")) {
            bottomToggleIcon.className = "fa-solid fa-chevron-up";
            toggleBottomBtn.title = "Maximizar Relatório";
        } else {
            bottomToggleIcon.className = "fa-solid fa-chevron-down";
            toggleBottomBtn.title = "Minimizar Relatório";
        }
        // Avisa o Leaflet que a tela mudou de tamanho
        setTimeout(() => state.map.invalidateSize(), 300);
    });

    // Navegação por Abas no Painel Inferior
    const tabButtons = document.querySelectorAll(".tab-btn");
    tabButtons.forEach(btn => {
        btn.addEventListener("click", (e) => {
            // Se o painel inferior estiver colapsado, expande ele ao clicar em abas
            if (bottomPanel.classList.contains("collapsed")) {
                bottomPanel.classList.remove("collapsed");
                bottomToggleIcon.className = "fa-solid fa-chevron-down";
                toggleBottomBtn.title = "Minimizar Relatório";
                setTimeout(() => state.map.invalidateSize(), 300);
            }

            const tabId = btn.getAttribute("data-tab");
            
            // Remove active de todos os botões e conteúdos
            tabButtons.forEach(b => b.classList.remove("active"));
            document.querySelectorAll(".tab-content").forEach(c => c.classList.remove("active"));
            
            // Adiciona no selecionado
            btn.classList.add("active");
            document.getElementById(tabId).classList.add("active");
        });
    });

    // Seleção de Sentido do Percurso (CW/CCW)
    document.querySelectorAll('input[name="calculation-direction"]').forEach(radio => {
        radio.addEventListener("change", (e) => {
            state.direction = e.target.value;
            // Se houver projeto carregado, recalcula a planimetria
            if (state.currentProject) {
                // Inverter o sentido pode exigir espelhar o vetor de confrontantes
                // Para manter simples, apenas recalculamos e renderizamos
                calculateAndRenderPlanimetry();
            }
        });
    });

    // Alteração de opções de Rótulos de Vértice
    document.getElementById("vertex-pattern-select").addEventListener("change", () => {
        if (state.currentProject) calculateAndRenderPlanimetry();
    });
    document.querySelectorAll('input[name="vertex-type"]').forEach(radio => {
        radio.addEventListener("change", () => {
            if (state.currentProject) calculateAndRenderPlanimetry();
        });
    });
    const inputsRotulo = ["vertex-prefix", "vertex-start-num", "vertex-digits", "vertex-suffix"];
    inputsRotulo.forEach(id => {
        document.getElementById(id).addEventListener("input", () => {
            if (state.currentProject) calculateAndRenderPlanimetry();
        });
    });

    // Busca na Biblioteca de Projetos
    document.getElementById("library-search-input").addEventListener("input", (e) => {
        const query = e.target.value.toLowerCase();
        document.querySelectorAll(".project-item").forEach(item => {
            const title = item.querySelector(".project-item-title").textContent.toLowerCase();
            const desc = item.querySelector(".project-item-desc").textContent.toLowerCase();
            if (title.includes(query) || desc.includes(query)) {
                item.style.display = "flex";
            } else {
                item.style.display = "none";
            }
        });
    });

    // Drag & Drop / Upload de Arquivos
    const fileUpload = document.getElementById("file-upload");
    fileUpload.addEventListener("change", (e) => {
        if (e.target.files.length > 0) {
            uploadFile(e.target.files[0]);
        }
    });

    // Atualização de Metadados via Botão Salvar no Cabeçalho
    document.getElementById("save-metadata-btn").addEventListener("click", saveCurrentProjectMetadata);

    // Ações de Vetorização / Desenho
    const startDrawBtn = document.getElementById("start-draw-btn");
    const finishDrawBtn = document.getElementById("finish-draw-btn");
    const cancelDrawBtn = document.getElementById("cancel-draw-btn");
    const drawControls = document.getElementById("draw-active-controls");

    startDrawBtn.addEventListener("click", () => {
        // Entrar no modo de desenho
        state.isDrawing = true;
        state.drawPoints = [];
        
        // Limpar mapa
        clearMapLayers();
        state.currentProject = null;
        
        // Ajustar interface
        startDrawBtn.style.display = "none";
        drawControls.style.display = "block";
        document.getElementById("projects-list").querySelectorAll(".project-item").forEach(item => {
            item.classList.remove("active");
        });
        
        state.map.getContainer().style.cursor = 'crosshair';
    });

    // Inserção Manual de Coordenadas
    document.getElementById("manual-coords-btn").addEventListener("click", openManualCoordsModal);

    cancelDrawBtn.addEventListener("click", () => {
        exitDrawingMode(false);
        // Recarregar último projeto se houver
        loadProjectsList();
    });

    finishDrawBtn.addEventListener("click", () => {
        if (state.drawPoints.length < 3) {
            alert("Um polígono precisa de no mínimo 3 vértices!");
            return;
        }
        // Abrir modal de criação de projeto
        document.getElementById("save-project-modal").style.display = "flex";
        // Preencher defaults
        document.getElementById("modal-project-name").value = "Escola Municipal / Imóvel";
        document.getElementById("modal-project-label").value = "NE-" + (state.projects.length + 1).toString().padStart(3, '0');
        document.getElementById("modal-project-address").value = "Endereço do Imóvel Desenhado";
    });

    // Fechar e Cancelar do Modal de Criação de Projeto
    document.getElementById("close-modal-btn").addEventListener("click", () => {
        document.getElementById("save-project-modal").style.display = "none";
    });
    document.getElementById("modal-cancel-btn").addEventListener("click", () => {
        document.getElementById("save-project-modal").style.display = "none";
    });

    // Ação Salvar Lote Vetorizado (Gravar no GeoPackage)
    document.getElementById("modal-save-btn").addEventListener("click", saveVectorizedProject);

    // Ações de Exportação
    document.getElementById("export-pdf-btn").addEventListener("click", printTechnicalReport);
    document.getElementById("export-blueprint-btn").addEventListener("click", printPlanimetricBlueprint);
    document.getElementById("export-csv-btn").addEventListener("click", exportCSV);
    document.getElementById("export-kml-btn").addEventListener("click", exportKML);
    document.getElementById("export-dxf-btn").addEventListener("click", exportDXF);

    // Botões do Editor de Planta A4
    document.getElementById("bp-close-btn").addEventListener("click", closeBlueprintEditor);
    document.getElementById("bp-cancel-btn").addEventListener("click", closeBlueprintEditor);
    document.getElementById("bp-download-btn").addEventListener("click", downloadBlueprintPDF);
    // Fecha o editor ao clicar no overlay (fora do painel)
    document.getElementById("blueprint-editor-overlay").addEventListener("click", (e) => {
        if (e.target.id === "blueprint-editor-overlay") closeBlueprintEditor();
    });
    // Tecla ESC fecha o editor
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && document.getElementById("blueprint-editor-overlay").style.display === "flex") {
            closeBlueprintEditor();
        }
    });

    // Ação Copiar Texto do Memorial
    document.getElementById("copy-desc-btn").addEventListener("click", async () => {
        const textarea = document.getElementById("memorial-text-area");
        const copyBtn = document.getElementById("copy-desc-btn");
        const originalText = copyBtn.innerHTML;

        // Feedback visual (aplicado em ambos os caminhos de sucesso)
        const showSuccess = () => {
            copyBtn.innerHTML = "<i class='fa-solid fa-check'></i> Copiado!";
            copyBtn.classList.remove("btn-secondary");
            copyBtn.classList.add("btn-success");
            setTimeout(() => {
                copyBtn.innerHTML = originalText;
                copyBtn.classList.remove("btn-success");
                copyBtn.classList.add("btn-secondary");
            }, 2000);
        };

        // Preferimos a Clipboard API assíncrona ( moderna, segura em HTTPS/localhost).
        // Mantemos o fallback via textarea+execCommand para contextos inseguros/antigos.
        const text = textarea.value;
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
                showSuccess();
                return;
            }
        } catch (err) {
            console.warn("Clipboard API falhou, usando fallback legado:", err);
        }

        // Fallback legado
        textarea.select();
        try {
            document.execCommand("copy");
            showSuccess();
        } catch (err) {
            console.error("Falha ao copiar memorial:", err);
            alert("Não foi possível copiar automaticamente. Selecione o texto e use Ctrl+C.");
        }
    });

    // Ação Botão "+ Novo" no topo da biblioteca
    document.getElementById("new-project-btn").addEventListener("click", () => {
        document.getElementById("start-draw-btn").click();
    });

    // Atualização em tempo real do memorial ao alterar metadados na sidebar
    const metadataInputs = [
        "art-input", "codigo-credenciado-input", "interessado-input", 
        "proprietario-input", "profissional-input", "crea-input", 
        "municipio-input", "estado-input"
    ];
    metadataInputs.forEach(id => {
        document.getElementById(id).addEventListener("input", () => {
            if (state.currentProject) {
                // Atualiza localmente no estado
                const key = id.replace("-input", "").replace("-", "_");
                state.currentProject[key] = document.getElementById(id).value.trim();
                calculateAndRenderPlanimetry();
            }
        });
    });
}

// 3. CARREGAR LISTA DE PROJETOS DO SERVIDOR (API)
function loadProjectsList(selectFileName = null) {
    const listEl = document.getElementById("projects-list");
    listEl.innerHTML = `<div class="loading-spinner"><i class="fa-solid fa-spinner fa-spin"></i> Carregando projetos...</div>`;
    
    fetch('/api/list_files')
        .then(res => res.json())
        .then(files => {
            state.projects = files;
            updateLandingCounters();
            listEl.innerHTML = "";
            
            if (files.length === 0) {
                listEl.innerHTML = `<div class="loading-spinner">Nenhum projeto na biblioteca. Envie um arquivo ou vetorize um lote!</div>`;
                return;
            }

            files.forEach(proj => {
                const item = document.createElement("div");
                item.className = "project-item";
                item.setAttribute("data-file", proj.file_name);
                
                item.innerHTML = `
                    <div class="project-item-info">
                        <div class="project-item-title">${proj.nome}</div>
                        <div class="project-item-desc">Rótulo: ${proj.rotulo} | ${proj.endereco}</div>
                    </div>
                    <div class="project-item-actions">
                        <span class="project-item-type">${proj.type}</span>
                        <button class="btn-delete-project" data-file="${proj.file_name}" title="Excluir este projeto da biblioteca">
                            <i class="fa-regular fa-trash-can"></i>
                        </button>
                    </div>
                `;
                
                // Evento para excluir o projeto ao clicar na lixeira
                const deleteBtn = item.querySelector(".btn-delete-project");
                deleteBtn.addEventListener("click", (e) => {
                    e.stopPropagation(); // Impede carregar o projeto ao tentar excluí-lo
                    if (confirm(`Deseja realmente excluir permanentemente o projeto "${proj.nome}" (${proj.file_name})? Esta ação apagará o arquivo físico do disco e não pode ser desfeita.`)) {
                        deleteProject(proj.file_name);
                    }
                });
                
                item.addEventListener("click", () => {
                    if (state.isDrawing) {
                        if (confirm("Você está no modo de vetorização. Deseja descartar o desenho atual?")) {
                            exitDrawingMode(false);
                        } else {
                            return;
                        }
                    }
                    loadProjectGeometry(proj.file_name);
                });
                
                listEl.appendChild(item);
            });

            // Seleciona um projeto por padrão
            if (selectFileName) {
                loadProjectGeometry(selectFileName);
            } else if (files.length > 0 && !state.currentProject) {
                // Tenta selecionar o LOTE.gpkg por padrão se ele existir
                const loteGpkg = files.find(f => f.file_name.toLowerCase() === 'lote.gpkg');
                if (loteGpkg) {
                    loadProjectGeometry(loteGpkg.file_name);
                } else {
                    loadProjectGeometry(files[0].file_name);
                }
            }
        })
        .catch(err => {
            console.error("Erro ao carregar lista de arquivos do servidor. Ativando Modo Demonstrativo (Mock Data):", err);
            activateDemoMode();
        });
}

// Atualiza os contadores do hero da landing page (Escolas / Hectares) a partir
// da lista de projetos carregada. Em modo real, antes nunca eram preenchidos.
function updateLandingCounters() {
    const countLotesEl = document.getElementById("landing-count-lotes");
    const countAreaEl = document.getElementById("landing-count-area");
    if (countLotesEl) countLotesEl.textContent = state.projects.length;

    let totalAreaHa = 0;
    state.projects.forEach(p => {
        const ha = cleanNumber(p.area_ha || (cleanNumber(p.area_m2) / 10000.0));
        totalAreaHa += ha;
    });
    if (countAreaEl) countAreaEl.textContent = formatter.ha.format(totalAreaHa);
}

// 4. CARREGAR GEOMETRIA E METADADOS DO PROJETO SELECIONADO
function loadProjectGeometry(fileName) {
    // Destaca o item na lista da barra lateral
    document.querySelectorAll(".project-item").forEach(item => {
        if (item.getAttribute("data-file") === fileName) {
            item.classList.add("active");
        } else {
            item.classList.remove("active");
        }
    });

    fetch(`/api/get_geometry?file=${encodeURIComponent(fileName)}`)
        .then(res => res.json())
        .then(data => {
            if (data.status === "error") {
                alert("Erro ao ler projeto: " + data.message);
                return;
            }

            state.currentProject = data;
            state.startIndex = 0; // Reseta ponto inicial para o primeiro vértice

            // Inicializa confrontantes e nomes de vértices customizados salvos no SQLite
            try {
                state.confrontantes = JSON.parse(data.confrontantes || "[]");
            } catch (e) {
                state.confrontantes = [];
            }
            try {
                state.customVertexNames = JSON.parse(data.vertex_names || "[]");
            } catch (e) {
                state.customVertexNames = [];
            }

            const nSegments = data.vertices.length;
            // Garante tamanho correto do array de confrontantes
            if (state.confrontantes.length !== nSegments) {
                const oldConf = state.confrontantes;
                state.confrontantes = new Array(nSegments).fill("");
                for (let i = 0; i < Math.min(oldConf.length, nSegments); i++) {
                    state.confrontantes[i] = oldConf[i];
                }
            }

            // Atualiza inputs no cabeçalho
            document.getElementById("project-name-input").value = data.nome;
            document.getElementById("project-label-input").value = data.rotulo;
            document.getElementById("project-address-input").value = data.endereco;

            // Atualiza inputs de dados do memorial na sidebar
            document.getElementById("art-input").value = data.art || "";
            document.getElementById("interessado-input").value = data.interessado || "";
            document.getElementById("proprietario-input").value = data.proprietario || "";
            document.getElementById("profissional-input").value = data.profissional || "";
            document.getElementById("crea-input").value = data.crea || "";
            document.getElementById("codigo-credenciado-input").value = data.codigo_credenciado || "G1P";
            document.getElementById("municipio-input").value = data.municipio || "";
            document.getElementById("estado-input").value = data.estado || "";

            // Atualiza cartões de metadados no mapa
            document.getElementById("info-crs").textContent = data.crs_display;
            document.getElementById("info-utm-zone").textContent = data.utm_zone;
            document.getElementById("info-convergence").textContent = data.convergence;
            document.getElementById("info-scale-factor").textContent = formatter.geo.format(data.scale_factor);

            // Renderiza polígono no mapa
            drawPolygonOnMap();
            
            // Calcula e preenche planilha / memorial
            calculateAndRenderPlanimetry();
        })
        .catch(err => {
            console.error("Erro ao carregar geometria do projeto:", err);
            alert("Erro ao ler geometria do GeoPackage no servidor.");
        });
}

// 5. DESENHAR POLÍGONO E VÉRTICES NO MAPA
function drawPolygonOnMap() {
    if (!state.currentProject) return;

    clearMapLayers();

    const vertices = state.currentProject.vertices;
    
    // Constrói array de coordenadas do Leaflet [lat, lng]
    const leafletCoords = vertices.map(v => [v.lat, v.lng]);
    
    // Desenha o polígono principal
    state.layers.polygon = L.polygon(leafletCoords, {
        color: '#58a6ff',
        fillColor: '#58a6ff',
        fillOpacity: 0.15,
        weight: 3,
        dashArray: '2, 2'
    }).addTo(state.map);

    // Adiciona pop-up com síntese de atributos e link do Google Maps ao clicar no polígono
    let center = { lat: 0, lng: 0 };
    try {
        if (state.layers.polygon && typeof state.layers.polygon.getBounds === 'function') {
            const bounds = state.layers.polygon.getBounds();
            if (bounds && typeof bounds.getCenter === 'function') {
                center = bounds.getCenter();
            }
        }
    } catch (e) {
        console.error("Erro ao obter centro do polígono para o Google Maps:", e);
    }
    const proj = state.currentProject;
    const areaVal = formatter.area.format(proj.area_m2);
    const haVal = formatter.ha.format(proj.area_ha);
    const perVal = formatter.metric.format(proj.perimeter_m);
    const numVerts = vertices.length;

    const popupContent = `
        <div class="map-popup-card">
            <div class="popup-title"><i class="fa-solid fa-school icon-blue"></i> ${proj.nome || "Lote Escolar"}</div>
            <div class="popup-meta"><strong>Código/Rótulo:</strong> ${proj.rotulo || "Sem Rótulo"}</div>
            <div class="popup-meta"><strong>Localização:</strong> ${proj.endereco || "Não Informado"}</div>
            <hr class="popup-divider">
            <div class="popup-metrics">
                <div class="popup-metric">
                    <span class="lbl">Área</span>
                    <span class="val">${areaVal} m² <span class="sub-val">/ ${haVal} ha</span></span>
                </div>
                <div class="popup-metric">
                    <span class="lbl">Perímetro</span>
                    <span class="val">${perVal} m</span>
                </div>
                <div class="popup-metric">
                    <span class="lbl">Vértices</span>
                    <span class="val">${numVerts} estações</span>
                </div>
            </div>
            <a href="https://www.google.com/maps/search/?api=1&query=${center.lat},${center.lng}" target="_blank" class="popup-gmaps-link">
                <i class="fa-solid fa-map-location-dot"></i> Abrir no Google Maps
            </a>
        </div>
    `;

    state.layers.polygon.bindPopup(popupContent, {
        maxWidth: 300,
        className: 'custom-leaflet-popup'
    });

    // Ajusta o zoom do mapa para enquadrar o polígono
    state.map.fitBounds(state.layers.polygon.getBounds(), { padding: [40, 40] });

    // Adiciona os marcadores nos vértices (com rótulos dinâmicos baseados no percurso planimétrico)
    updateMapVertexMarkers();
}

// Atualizar marcadores e rótulos dos vértices de acordo com a nomenclatura dinâmica
function updateMapVertexMarkers() {
    if (!state.currentProject) return;
    
    state.layers.verticesGroup.clearLayers();
    
    const orderedVertices = getOrderedVerticesList();
    const names = getVertexNamesList(orderedVertices.length);
    
    orderedVertices.forEach((v, index) => {
        const isStart = (index === 0);
        const name = names[index];
        
        // Ícone div customizado para o rótulo do vértice
        const iconClass = isStart ? "vertex-label vertex-start" : "vertex-label";
        const iconHtml = `<div>${name}</div>`;
        
        const divIcon = L.divIcon({
            className: iconClass,
            html: iconHtml,
            iconSize: [28, 28],
            iconAnchor: [14, 14]
        });

        // Marcador interativo
        const marker = L.marker([v.lat, v.lng], { icon: divIcon }).addTo(state.layers.verticesGroup);
        
        // Pop-up informativo ao passar mouse ou clicar
        const tooltipContent = `
            <strong>${name}</strong><br>
            E (X): ${formatter.metric.format(v.e)} m<br>
            N (Y): ${formatter.metric.format(v.n)} m<br>
            Lat: ${formatter.geo.format(v.lat)}°<br>
            Lon: ${formatter.geo.format(v.lng)}°<br>
            <span style="color: var(--accent-green); font-size:10px; font-weight:bold;">Clique para definir como Ponto Inicial (P1)</span>
        `;
        marker.bindTooltip(tooltipContent, { direction: 'top', offset: [0, -10] });
        
        // Ao clicar no vértice, define-o como ponto inicial de cálculo
        marker.on('click', () => {
            // Acha o índice original deste vértice no array global
            const originalIndex = state.currentProject.vertices.findIndex(ov => ov.id === v.id);
            if (originalIndex !== -1) {
                state.startIndex = originalIndex;
                calculateAndRenderPlanimetry();
            }
        });
    });
}

// 6. CÁLCULO PLANIMÉTRICO E RENDERIZAÇÃO DE RELATÓRIO
function calculateAndRenderPlanimetry() {
    if (!state.currentProject) return;

    const vertices = state.currentProject.vertices;
    const numPoints = vertices.length;

    // 1. Obter a lista ordenada de vértices com base no ponto inicial e sentido de percurso
    const ordered = getOrderedVerticesList();
    
    // 2. Gerar nomes dos vértices de acordo com a configuração de rótulos
    const vertexNames = getVertexNamesList(numPoints);

    // 3. Atualizar marcadores no mapa com a nova ordem de numeração
    updateMapVertexMarkers();

    // 4. Limpar e remontar tabela planimétrica no frontend
    const tableBody = document.querySelector("#planimetry-table tbody");
    tableBody.innerHTML = "";

    // Armazenará trechos para gerar o Memorial Descritivo
    const segments = [];

    // Preenche as linhas da tabela
    for (let i = 0; i < numPoints; i++) {
        const ptA = ordered[i];
        // O próximo ponto (se for o último, liga de volta ao primeiro)
        const nextIndex = (i + 1) % numPoints;
        const ptB = ordered[nextIndex];

        // Cálculos Métricos em UTM (distância e azimute de quadrícula)
        const dE = ptB.e - ptA.e;
        const dN = ptB.n - ptA.n;

        // Distância linear 2D
        const dist = Math.sqrt(dE*dE + dN*dN);

        // Azimute em radianos (ângulo horário a partir do norte - eixo Y)
        // atan2(x, y) no JS recebe (y, x). Para azimute, passamos (dE, dN)
        let azRad = Math.atan2(dE, dN);
        if (azRad < 0) {
            azRad += 2 * Math.PI;
        }
        
        // Conversão para graus decimais
        const azDeg = azRad * (180.0 / Math.PI);
        
        // Formatação GMS (Graus, Minutos, Segundos Inteiros)
        const gms = decimalToGMS(azDeg);
        const azStr = `${gms.d}° ${gms.m}' ${gms.s}"`;

        // Recupera o confrontante salvo na posição correspondente deste segmento
        // Recupera o confrontante salvo usando o ID físico original do vértice de partida
        const confrontante = state.confrontantes[ptA.id - 1] || "";

        // Guarda as informações calculadas para gerar o memorial
        segments.push({
            fromName: vertexNames[i],
            toName: vertexNames[nextIndex],
            latA: ptA.lat,
            lonA: ptA.lng,
            eA: ptA.e,
            nA: ptA.n,
            latB: ptB.lat,
            lonB: ptB.lng,
            eB: ptB.e,
            nB: ptB.n,
            azimuthStr: azStr,
            azimuthDeg: azDeg,
            distance: dist,
            confrontante: confrontante
        });

        // Cria a linha da tabela
        const latGMS = formatDecimalToGMS(ptA.lat, 2);
        const lngGMS = formatDecimalToGMS(ptA.lng, 2);

        const row = document.createElement("tr");
        row.innerHTML = `
            <td class="vertex-name-cell" contenteditable="true" data-index="${i}" style="font-weight: 600; color: #f0f6fc; cursor: text;" placeholder="Vértice">${vertexNames[i]}</td>
            <td>${formatter.metric.format(ptA.e)}</td>
            <td>${formatter.metric.format(ptA.n)}</td>
            <td style="color: var(--text-secondary);">${latGMS}</td>
            <td style="color: var(--text-secondary);">${lngGMS}</td>
            <td style="font-weight: 500; color: var(--accent-blue);">${azStr}</td>
            <td style="font-weight: 600; color: var(--accent-green);">${formatter.metric.format(dist)} m</td>
            <td class="confrontante-td">
                <div class="confrontante-cell" contenteditable="true" data-index="${i}" placeholder="Confrontante">${confrontante}</div>
            </td>
        `;

        tableBody.appendChild(row);
    }

    // Armazena os segmentos globalmente no estado
    state.segments = segments;

    // Adiciona evento de edição nas células de nomes de vértices
    document.querySelectorAll(".vertex-name-cell").forEach(cell => {
        cell.addEventListener("input", (e) => {
            const index = parseInt(e.target.getAttribute("data-index"));
            const ptA = ordered[index];
            const newName = e.target.textContent.trim();
            
            // Garante tamanho do array de nomes customizados
            if (state.customVertexNames.length < numPoints) {
                const old = state.customVertexNames;
                state.customVertexNames = new Array(numPoints).fill("");
                for (let k = 0; k < old.length; k++) {
                    state.customVertexNames[k] = old[k];
                }
            }
            state.customVertexNames[ptA.id - 1] = newName;
            
            // Propaga a mudança de nome no segmento correspondente
            if (state.segments[index]) {
                state.segments[index].fromName = newName;
            }
            const prevIndex = (index - 1 + numPoints) % numPoints;
            if (state.segments[prevIndex]) {
                state.segments[prevIndex].toName = newName;
            }
            
            // Atualiza o texto do memorial descritivo em tempo real
            renderMemorialText(state.segments);
        });

        cell.addEventListener("blur", () => {
            // Atualiza marcadores do mapa com os novos nomes editados ao perder o foco
            updateMapVertexMarkers();
        });
    });

    // Adiciona evento de edição nas células de confrontantes
    document.querySelectorAll(".confrontante-cell").forEach(cell => {
        cell.addEventListener("input", (e) => {
            const index = parseInt(e.target.getAttribute("data-index"));
            const ptA = ordered[index];
            state.confrontantes[ptA.id - 1] = e.target.textContent.trim();
            if (state.segments[index]) {
                state.segments[index].confrontante = e.target.textContent.trim();
            }
            // Atualiza o memorial descritivo em tempo real à medida que o usuário escreve
            renderMemorialText(state.segments);
        });
    });

    // 5. Atualiza os Cartões de Resumos no rodapé
    document.getElementById("sum-area-m2").textContent = formatter.area.format(state.currentProject.area_m2);
    document.getElementById("sum-area-ha").textContent = formatter.ha.format(state.currentProject.area_ha);
    document.getElementById("sum-perimeter").textContent = formatter.metric.format(state.currentProject.perimeter_m);

    // 6. Gera o Memorial Descritivo inicial
    renderMemorialText(state.segments);
}

// Retorna a lista de vértices reordenada a partir do ponto inicial e do sentido
function getOrderedVerticesList() {
    const vertices = state.currentProject.vertices;
    const N = vertices.length;
    const ordered = [];

    if (state.direction === "CW") {
        // Horário: caminha para frente (i+1)
        for (let i = 0; i < N; i++) {
            const idx = (state.startIndex + i) % N;
            ordered.push(vertices[idx]);
        }
    } else {
        // Anti-horário: caminha para trás (i-1)
        for (let i = 0; i < N; i++) {
            let idx = (state.startIndex - i) % N;
            if (idx < 0) idx += N;
            ordered.push(vertices[idx]);
        }
    }
    return ordered;
}

// Gera a lista de nomes/rótulos dos vértices
function getVertexNamesList(count) {
    const pattern = document.getElementById("vertex-pattern-select").value;
    const type = document.querySelector('input[name="vertex-type"]:checked').value; // M, V, P
    const prefix = document.getElementById("vertex-prefix").value;
    const startNum = parseInt(document.getElementById("vertex-start-num").value) || 1;
    const digits = parseInt(document.getElementById("vertex-digits").value) || 4;
    const suffix = document.getElementById("vertex-suffix").value;

    const ordered = getOrderedVerticesList();
    const names = [];
    for (let i = 0; i < count; i++) {
        const v = ordered[i];
        // Se o usuário já tiver editado/customizado o nome deste vértice baseado no seu ID físico, use-o!
        if (state.customVertexNames && state.customVertexNames[v.id - 1]) {
            names.push(state.customVertexNames[v.id - 1]);
            continue;
        }

        const num = startNum + i;
        const numStr = num.toString().padStart(digits, '0');
        
        if (pattern === "incra") {
            // Padrão INCRA/SIGEF: prefixo-tipo-num
            names.push(`${prefix}${type}-${numStr}${suffix}`);
        } else {
            // Padrão Convencional: tipo-num
            names.push(`${prefix}${type}${numStr}${suffix}`);
        }
    }
    return names;
}

// Converte graus decimais para DMS (Graus, Minutos, Segundos Inteiros)
function decimalToGMS(deg) {
    const d = Math.floor(deg);
    const m_dec = (deg - d) * 60;
    const m = Math.floor(m_dec);
    let s = Math.round((m_dec - m) * 60);

    // Ajusta estouros de arredondamento
    if (s === 60) {
        s = 0;
        m += 1;
    }
    if (m === 60) {
        m = 0;
        d += 1;
    }
    return { d: d, m: m, s: s };
}

// Converte coordenadas em graus decimais para a string GMS com precisão ajustável nos segundos
function formatDecimalToGMS(decimalDegree, decimalPlacesForSeconds = 0) {
    const isNegative = decimalDegree < 0;
    const absDegree = Math.abs(decimalDegree);
    
    let d = Math.floor(absDegree);
    let m_dec = (absDegree - d) * 60;
    let m = Math.floor(m_dec);
    
    let s = (m_dec - m) * 60;
    const factor = Math.pow(10, decimalPlacesForSeconds);
    s = Math.round(s * factor) / factor;
    
    if (s >= 60) {
        s = 0;
        m += 1;
    }
    if (m >= 60) {
        m = 0;
        d += 1;
    }
    
    const sStr = s.toFixed(decimalPlacesForSeconds).replace('.', ',');
    const dSigned = isNegative ? -d : d;
    
    return `${dSigned}° ${m.toString().padStart(2, '0')}' ${sStr}"`;
}

function getConfrontationDirection(azimuthDeg, direction) {
    let az = azimuthDeg % 360;
    if (az < 0) az += 360;
    
    if (direction === "CW") {
        if (az >= 45 && az < 135) {
            return "ao NORTE";
        } else if (az >= 135 && az < 225) {
            return "a LESTE";
        } else if (az >= 225 && az < 315) {
            return "ao SUL";
        } else {
            return "a OESTE";
        }
    } else {
        if (az >= 45 && az < 135) {
            return "ao SUL";
        } else if (az >= 135 && az < 225) {
            return "a OESTE";
        } else if (az >= 225 && az < 315) {
            return "ao NORTE";
        } else {
            return "a LESTE";
        }
    }
}

// Determina o artigo definido correto ("o" ou "a") para um confrontante,
// baseado no gênero da primeira palavra significativa (categoria do confrontante).
// Ex.: "Rua Silva Ramos" -> "a" (Rua é feminino); "Terreno Particular" -> "o" (masculino).
// O memorial é padronizado em "com a", mas quando o confrontante é masculino
// (ex.: imóvel, terreno, rio, beco), o correto é "com o".
function getConfrontanteArticle(confrontante) {
    if (!confrontante) return "a"; // padrão feminino (mantém o comportamento legado)

    const normalize = (s) =>
        s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

    // Artigos/preposições iniciais que devem ser pulados para encontrar a
    // primeira palavra significativa (ex.: "do Posto", "da Escola").
    const skipWords = new Set(["o", "a", "os", "as", "de", "do", "da", "dos", "das", "e", "em", "no", "na"]);

    // Abreviações de logradouros (sem ponto/acentos) -> gênero conhecido
    const abbrevMap = {
        av: "a", avenida: "a",
        r: "a", rua: "a",
        tv: "a", travessa: "a",
        pca: "a", pç: "a", praca: "a",
        est: "a", estrada: "a",
        rod: "a", rodovia: "a",
        al: "a", alameda: "a",
        vl: "a", vila: "a",
        q: "a", qd: "a", quadra: "a",
        bc: "o", beco: "o",
        lt: "o", lote: "o",
        vd: "o", viaduto: "o",
        jr: "o", jardim: "o",
        pq: "o", parque: "o",
        pc: "a"
    };

    // Lista explícita de palavras com gênero conhecido (normalizadas, sem acento).
    // Inclui os casos que fogem da regra de terminação (-a/-o).
    const explicitWords = {
        // MASCULINOS
        terreno: "o", imovel: "o", condominio: "o", predio: "o", edificio: "o",
        galpao: "o", patio: "o", muro: "o", portao: "o", lote: "o",
        rio: "o", igarape: "o", riacho: "o", corrego: "o",
        mangue: "o", brejo: "o", charco: "o", bosque: "o", pomar: "o", horto: "o",
        lago: "o", mar: "o", oceano: "o", canal: "o", furo: "o", parana: "o",
        vale: "o", morro: "o", monte: "o", outeiro: "o", espigao: "o",
        talvegue: "o", leito: "o", shopping: "o", centro: "o", clube: "o",
        hospital: "o", estadio: "o", ginasio: "o", mercado: "o", supermercado: "o",
        posto: "o", sitio: "o", rancho: "o", haras: "o", beco: "o", viaduto: "o",
        // FEMININOS
        area: "a", zona: "a", chacara: "a", fazenda: "a", gleba: "a",
        matricula: "a", casa: "a", escola: "a", igreja: "a", capela: "a",
        industria: "a", fabrica: "a", usina: "a", companhia: "a",
        associacao: "a", fundacao: "a", concessionaria: "a", prefeitura: "a",
        secretaria: "a", cooperativa: "a", empresa: "a", construtora: "a",
        imobiliaria: "a", granja: "a", margem: "a", faixa: "a", linha: "a",
        serra: "a", cachoeira: "a", lagoa: "a", baia: "a", enseada: "a",
        bacia: "a", vertente: "a", picada: "a", passagem: "a",
        avenida: "a", rua: "a", travessa: "a", praca: "a", estrada: "a",
        rodovia: "a", alameda: "a", vila: "a", quadra: "a",
        limitante: "a" // padrão do placeholder "LIMITANTE NÃO DEFINIDO"
    };

    // Tenta resolver o gênero a partir de uma palavra (categoria) candidata.
    const resolveFromWord = (rawWord) => {
        if (!rawWord) return null;
        const fw = normalize(rawWord.replace(/[.,]/g, ""));
        if (!fw) return null;
        if (abbrevMap[fw]) return abbrevMap[fw];
        if (explicitWords[fw]) return explicitWords[fw];
        return null;
    };

    const words = confrontante.trim().split(/\s+/).filter(w => w);

    // 1. Procura a PRIMEIRA palavra significativa (pulando artigos/preposições).
    let firstWord = "";
    for (const w of words) {
        const clean = w.replace(/[.,]/g, "");
        if (clean && !skipWords.has(clean.toLowerCase())) {
            firstWord = clean;
            break;
        }
    }

    // 2. Tenta resolver pela primeira palavra.
    const fromFirst = resolveFromWord(firstWord);
    if (fromFirst) return fromFirst;

    // 3. Se a primeira palavra não for uma categoria conhecida (ex.: nome próprio
    //    de estabelecimento como "Manaus Plaza Shopping"), tenta a ÚLTIMA palavra,
    //    que costuma ser a categoria nesses casos ("shopping" -> "o").
    if (words.length > 1) {
        const lastWord = words[words.length - 1].replace(/[.,]/g, "");
        const fromLast = resolveFromWord(lastWord);
        if (fromLast) return fromLast;
    }

    // 4. Fallback: regra por terminação da primeira palavra significativa.
    const fw = normalize(firstWord);
    if (fw.endsWith("a")) return "a";
    if (fw.endsWith("o")) return "o";
    // Sufixos tipicamente femininos (qualidade, viagem, ação, etc.)
    if (/(ade|gem|cao|sao|tude|ura|ice)$/.test(fw)) return "a";

    // Padrão conservador quando não há indicação clara (mantém o "com a" legado)
    return "a";
}

// 7. GERADOR AUTOMÁTICO DE MEMORIAL DESCRITIVO
function renderMemorialText(segments) {
    if (!state.currentProject || segments.length === 0) return;

    // Metadados do Memorial da Sidebar/Cabeçalho
    const art = document.getElementById("art-input").value.trim() || "";
    const dataAtual = new Date().toLocaleDateString('pt-BR');
    const interessado = document.getElementById("interessado-input").value.trim() || "";
    const proprietario = document.getElementById("proprietario-input").value.trim() || "";
    const profissional = document.getElementById("profissional-input").value.trim() || "";
    const crea = document.getElementById("crea-input").value.trim() || "";
    const codigo_credenciado = document.getElementById("codigo-credenciado-input").value.trim() || "G1P";
    const municipio = document.getElementById("municipio-input").value.trim() || "";
    const estado = document.getElementById("estado-input").value.trim() || "";

    // Informações da Geometria do Projeto
    const areaM2_2dec = formatter.area.format(state.currentProject.area_m2);
    const perimeter_2dec = formatter.metric.format(state.currentProject.perimeter_m);
    
    // Configurações do Sentido de Cálculo
    const directionEl = document.querySelector('input[name="calculation-direction"]:checked');
    const direction = directionEl ? directionEl.value : "CW";

    // Vértice inicial
    const startSeg = segments[0];

    // Formata coordenadas do ponto inicial (Easting = E/X, Northing = N/Y de forma exata)
    const startE_val = formatter.metric.format(startSeg.eA);
    const startN_val = formatter.metric.format(startSeg.nA);

    let txt = `MEMORIAL DESCRITIVO DA PARCELA - ART. Nº: ${art}\n`;
    txt += `Data: ${dataAtual}\n`;
    txt += `Interessado: ${interessado}\n`;
    txt += `Proprietário/Possuidor: ${proprietario}\n`;
    txt += `Estado: ${estado}\n`;
    txt += `Município: ${municipio}\n`;
    txt += `Área UTM (m²): ${areaM2_2dec} m²\n`;
    txt += `Perímetro (m): ${perimeter_2dec} m\n`;
    txt += `Profissional: ${profissional}\n`;
    txt += `CREA: ${crea}\n`;
    txt += `Código do Credenciado: ${codigo_credenciado}\n\n`;
    
    txt += `Inicia-se a descrição deste perímetro no vértice ${startSeg.fromName}, definido pelas coordenadas E (UTM): ${startE_val} m e N (UTM): ${startN_val} m; `;

    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        const nextVertex = seg.toName;
        
        // Define a direção do confronto automaticamente baseado no azimute
        const dirConfronto = getConfrontationDirection(seg.azimuthDeg, direction);
        
        // Define o confrontante (ou um placeholder claro se não preenchido)
        const confText = seg.confrontante ? seg.confrontante.trim() : "LIMITANTE NÃO DEFINIDO";

        // Determina o artigo correto ("o" ou "a") conforme o gênero do confrontante.
        // O memorial é padronizado em "com a", mas quando o confrontante é masculino
        // (ex.: "Terreno Particular", "Rio Negro"), o correto é "com o".
        const artigoConf = getConfrontanteArticle(confText);
        
        // Formata azimute e distância
        const azStr = seg.azimuthStr;
        const distStr = formatter.metric.format(seg.distance);

        // Formata coordenadas do vértice de destino
        const destE_val = formatter.metric.format(seg.eB);
        const destN_val = formatter.metric.format(seg.nB);

        if (i === segments.length - 1) {
            // Último trecho (fechamento)
            txt += `deste, segue confrontando ${dirConfronto}, com ${artigoConf} ${confText}, com azimute ${azStr} e distância de ${distStr} m até o vértice ${nextVertex}, encerrando este perímetro.`;
        } else {
            // Trecho intermediário
            txt += `deste, segue confrontando ${dirConfronto}, com ${artigoConf} ${confText}, com azimute ${azStr} e distância de ${distStr} m até o vértice ${nextVertex}, definido pelas coordenadas E (UTM): ${destE_val} m e N (UTM): ${destN_val} m; `;
        }
    }

    // Rodapé de especificações cartográficas dinâmico
    const cm = state.currentProject.utm_central_meridian || "Não Informado";
    const zone = state.currentProject.utm_zone || "Não Informada";
    
    txt += `\n\nTodas as coordenadas aqui descritas estão georreferenciadas ao Sistema Geodésico Brasileiro e encontram-se representadas no Sistema UTM, referenciadas ao Meridiano Central ${cm} WGr, fuso ${zone}, tendo como datum o SIRGAS-2000. Todos os azimutes e distâncias, área e perímetro foram calculados no plano de projeção UTM`;

    document.getElementById("memorial-text-area").value = txt;
}

// 8. SALVAR METADADOS ATUALIZADOS DO PROJETO NO BACKEND
// (Implementado no final do arquivo)

// 9. EVENTO DE CLIQUE PARA MODO VETORIZAÇÃO (DESENHO)
function handleMapClick(e) {
    if (!state.isDrawing) return;

    const latlng = e.latlng;
    state.drawPoints.push({ lat: latlng.lat, lng: latlng.lng });

    // Desenha marcador no ponto
    const marker = L.marker(latlng, {
        draggable: true,
        icon: L.divIcon({
            className: 'vertex-label',
            html: `<div>${state.drawPoints.length}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12]
        })
    }).addTo(state.map);

    // Evento de arrastar o marcador para ajuste
    marker.on('drag', () => {
        const index = state.drawMarkers.indexOf(marker);
        if (index !== -1) {
            const newPos = marker.getLatLng();
            state.drawPoints[index] = { lat: newPos.lat, lng: newPos.lng };
            updateDrawingPolyline();
        }
    });

    // Clique duplo no marcador exclui ele
    marker.on('dblclick', () => {
        const index = state.drawMarkers.indexOf(marker);
        if (index !== -1) {
            marker.remove();
            state.drawMarkers.splice(index, 1);
            state.drawPoints.splice(index, 1);
            // Re-numera rótulos dos marcadores restantes
            state.drawMarkers.forEach((m, idx) => {
                const icon = L.divIcon({
                    className: 'vertex-label',
                    html: `<div>${idx + 1}</div>`,
                    iconSize: [24, 24],
                    iconAnchor: [12, 12]
                });
                m.setIcon(icon);
            });
            updateDrawingPolyline();
        }
    });

    state.drawMarkers.push(marker);
    updateDrawingPolyline();
}

// Atualizar linha do lote desenhado
function updateDrawingPolyline() {
    if (state.drawPolyline) {
        state.drawPolyline.remove();
    }

    if (state.drawPoints.length > 1) {
        const latlngs = state.drawPoints.map(p => [p.lat, p.lng]);
        
        // Se temos mais de 2 pontos, desenhamos como polígono fechado para visualização
        if (state.drawPoints.length >= 3) {
            latlngs.push(latlngs[0]); // Fecha a linha
        }
        
        state.drawPolyline = L.polyline(latlngs, {
            color: '#d29922',
            weight: 3,
            dashArray: '5, 5'
        }).addTo(state.map);
    }
}

// Salvar lote vetorizado como novo GeoPackage
function saveVectorizedProject() {
    const nome = document.getElementById("modal-project-name").value.trim();
    const rotulo = document.getElementById("modal-project-label").value.trim();
    const endereco = document.getElementById("modal-project-address").value.trim();

    if (!nome || !rotulo || !endereco) {
        alert("Preencha todos os campos do modal!");
        return;
    }

    const coordsToSend = (state.drawPoints && state.drawPoints.length >= 3) 
        ? state.drawPoints 
        : (state.currentProject && state.currentProject.vertices)
            ? state.currentProject.vertices.map(v => ({ lat: v.lat, lng: v.lng }))
            : [];

    if (state.demoMode) {
        // Simula o cálculo no frontend e salva na memória
        const num = coordsToSend.length;
        let areaSum = 0;
        let perimeterSum = 0;
        const tempUTM = coordsToSend.map((pt, idx) => {
            const dLat = pt.lat - (-3.1251);
            const dLng = pt.lng - (-60.0241);
            const e = 163901.50 + (dLng * 111000.0 * Math.cos(-3.1251 * Math.PI / 180));
            const n = 9654101.20 + (dLat * 111000.0);
            return { e, n };
        });
        for (let i = 0; i < num; i++) {
            const p1 = tempUTM[i];
            const p2 = tempUTM[(i + 1) % num];
            areaSum += (p1.e * p2.n) - (p2.e * p1.n);
            const dE = p2.e - p1.e;
            const dN = p2.n - p1.n;
            perimeterSum += Math.sqrt(dE*dE + dN*dN);
        }
        const area_m2 = Math.abs(areaSum) / 2.0;

        const newFile = "escola_vetorizada_" + Math.random().toString(36).substring(2, 9) + ".gpkg";
        const newProj = {
            file_name: newFile,
            nome: nome,
            rotulo: rotulo,
            endereco: endereco,
            art: "",
            interessado: "",
            proprietario: "",
            profissional: "",
            crea: "",
            codigo_credenciado: "G1P",
            municipio: "Manaus",
            estado: "Amazonas",
            area_m2: area_m2,
            area_ha: area_m2 / 10000.0,
            perimeter_m: perimeterSum,
            utm_zone: "21S",
            utm_central_meridian: -57,
            convergence: "0° 12' 30\"",
            convergence_deg: 0.2083,
            scale_factor: 0.9996,
            crs_display: "SIRGAS 2000 / UTM zone 21S",
            status_processo: "Novo",
            prazo_processo: "",
            responsavel_processo: "",
            confrontantes: JSON.stringify(new Array(num).fill("")),
            vertex_names: JSON.stringify(coordsToSend.map((_, idx) => `V-${(idx+1).toString().padStart(4, '0')}`)),
            vertices: coordsToSend.map((pt, idx) => ({
                id: idx + 1,
                lat: pt.lat,
                lng: pt.lng,
                e: tempUTM[idx].e,
                n: tempUTM[idx].n
            }))
        };

        state.projects.push(newProj);
        document.getElementById("save-project-modal").style.display = "none";
        exitDrawingMode(true);
        
        renderProjectsListDemo();
        loadProjectGeometryDemo(newFile);
        initDashboardCharts();
        renderProcessesTable();
        alert("(Modo Demonstrativo) Lote vetorizado salvo temporariamente em memória!");
        return;
    }

    const payload = {
        nome: nome,
        rotulo: rotulo,
        endereco: endereco,
        coords: coordsToSend,
        utm_zone: (state.currentProject && state.currentProject.utm_zone) ? parseInt(state.currentProject.utm_zone.replace(/\D/g, "")) : null
    };

    fetch('/api/create_project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    })
    .then(res => res.json())
    .then(resData => {
        if (resData.status === "success") {
            document.getElementById("save-project-modal").style.display = "none";
            exitDrawingMode(true);
            
            // Recarrega biblioteca selecionando o novo projeto criado
            loadProjectsList(resData.file_name);
            alert("Lote vetorizado com sucesso e salvo em formato GeoPackage!");
        } else {
            alert("Erro ao salvar projeto: " + resData.message);
        }
    })
    .catch(err => {
        console.error("Erro ao salvar projeto desenhado:", err);
        alert("Erro ao comunicar com o servidor para salvar o vetor.");
    });
}

function exitDrawingMode(success = false) {
    state.isDrawing = false;
    state.map.getContainer().style.cursor = '';
    document.getElementById("start-draw-btn").style.display = "block";
    document.getElementById("draw-active-controls").style.display = "none";
    document.getElementById("save-project-modal").style.display = "none";

    // Limpa desenhos temporários
    state.drawMarkers.forEach(m => m.remove());
    state.drawMarkers = [];
    state.drawPoints = [];
    if (state.drawPolyline) {
        state.drawPolyline.remove();
        state.drawPolyline = null;
    }
}

// 10. UPLOAD DE ARQUIVOS (GPKG OU ZIP DE SHAPEFILE)
function uploadFile(file) {
    const statusEl = document.getElementById("upload-status");
    statusEl.className = "status-msg";
    statusEl.innerHTML = "<i class='fa-solid fa-spinner fa-spin'></i> Enviando e processando arquivo...";
    statusEl.style.display = "block";

    const reader = new FileReader();
    reader.onload = function(e) {
        const binData = e.target.result;
        
        fetch('/api/upload', {
            method: 'POST',
            headers: {
                'X-File-Name': file.name,
                'Content-Type': 'application/octet-stream'
            },
            body: binData
        })
        .then(res => res.json())
        .then(data => {
            if (data.status === "success") {
                statusEl.className = "status-msg success";
                statusEl.innerHTML = `<i class="fa-solid fa-circle-check"></i> Importado! ${file.name} foi convertido e salvo.`;
                setTimeout(() => statusEl.style.display = "none", 4000);
                
                // Recarrega biblioteca focando no novo projeto
                loadProjectsList(data.file_name);
            } else {
                statusEl.className = "status-msg error";
                statusEl.textContent = "Erro: " + data.message;
            }
        })
        .catch(err => {
            console.error("Erro no envio:", err);
            statusEl.className = "status-msg error";
            statusEl.textContent = "Erro de rede ao importar arquivo.";
        });
    };
    reader.readAsArrayBuffer(file);
}

// 11. EXPORTADOR KML (GOOGLE EARTH)
function exportKML() {
    if (!state.currentProject) return;

    const nome = document.getElementById("project-name-input").value || "Escola_SEMED";
    const ordered = getOrderedVerticesList();
    const names = getVertexNamesList(ordered.length);

    let kml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
    kml += `<kml xmlns="http://www.opengis.net/kml/2.2">\n`;
    kml += `  <Document>\n`;
    kml += `    <name>${nome}</name>\n`;
    kml += `    <description>Projeto Planimétrico SEMED</description>\n`;
    
    // Estilos do Polígono (Linha azul elétrico, preenchimento transparente)
    kml += `    <Style id="lot_style">\n`;
    kml += `      <LineStyle>\n`;
    kml += `        <color>ffffaa00</color>\n`; // AABBGGRR (Blue 100% opaque)
    kml += `        <width>3</width>\n`;
    kml += `      </LineStyle>\n`;
    kml += `      <PolyStyle>\n`;
    kml += `        <color>33ffaa00</color>\n`; // 20% opacity fill
    kml += `      </PolyStyle>\n`;
    kml += `    </Style>\n`;

    // Desenha Polígono
    kml += `    <Placemark>\n`;
    kml += `      <name>Limite do Imóvel</name>\n`;
    kml += `      <styleUrl>#lot_style</styleUrl>\n`;
    kml += `      <Polygon>\n`;
    kml += `        <outerBoundaryIs>\n`;
    kml += `          <LinearRing>\n`;
    kml += `            <coordinates>\n`;
    ordered.forEach(v => {
        kml += `              ${v.lng},${v.lat},0\n`;
    });
    // Fecha o anel kml repetindo o primeiro
    kml += `              ${ordered[0].lng},${ordered[0].lat},0\n`;
    kml += `            </coordinates>\n`;
    kml += `          </LinearRing>\n`;
    kml += `        </outerBoundaryIs>\n`;
    kml += `      </Polygon>\n`;
    kml += `    </Placemark>\n`;

    // Desenha Placemarks para os vértices individuais
    ordered.forEach((v, index) => {
        kml += `    <Placemark>\n`;
        kml += `      <name>${names[index]}</name>\n`;
        kml += `      <description>Vértice do Lote. E:${v.e.toFixed(2)}, N:${v.n.toFixed(2)}</description>\n`;
        kml += `      <Point>\n`;
        kml += `        <coordinates>${v.lng},${v.lat},0</coordinates>\n`;
        kml += `      </Point>\n`;
        kml += `    </Placemark>\n`;
    });

    kml += `  </Document>\n`;
    kml += `</kml>\n`;

    downloadBlob(kml, `${nome.replace(/\s+/g, '_')}_vetorial.kml`, "application/vnd.google-earth.kml+xml");
}

// Função utilitária para escapar campos no CSV seguindo a especificação RFC 4180
function escapeCSVField(val) {
    if (val === null || val === undefined) return "";
    let str = val.toString().trim();
    // Se o campo contém aspas duplas, ponto e vírgula ou quebras de linha, envolvemos em aspas e duplicamos as aspas internas
    if (str.includes('"') || str.includes(';') || str.includes('\n') || str.includes('\r')) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

// 12. EXPORTADOR CSV (TABELA EXCEL)
function exportCSV() {
    if (!state.currentProject) return;

    const nome = document.getElementById("project-name-input").value || "Escola_SEMED";
    const ordered = getOrderedVerticesList();
    const names = getVertexNamesList(ordered.length);

    let csv = "\ufeff" + `Estacao;Coordenada E (X);Coordenada N (Y);Latitude;Longitude;Azimute;Distancia (m);Confrontante\n`;

    for (let i = 0; i < ordered.length; i++) {
        const ptA = ordered[i];
        const nextIndex = (i + 1) % ordered.length;
        const ptB = ordered[nextIndex];

        // Cálculos
        const dE = ptB.e - ptA.e;
        const dN = ptB.n - ptA.n;
        const dist = Math.sqrt(dE*dE + dN*dN);
        let azRad = Math.atan2(dE, dN);
        if (azRad < 0) azRad += 2 * Math.PI;
        const azDeg = azRad * (180.0 / Math.PI);
        const gms = decimalToGMS(azDeg);
        const azStr = `${gms.d}° ${gms.m}' ${gms.s}"`;
        const conf = state.confrontantes[i] || "";

        csv += `${escapeCSVField(names[i])};`;
        csv += `${escapeCSVField(formatter.metric.format(ptA.e).replace(/\./g, ''))};`;
        csv += `${escapeCSVField(formatter.metric.format(ptA.n).replace(/\./g, ''))};`;
        csv += `${escapeCSVField(formatDecimalToGMS(ptA.lat, 2))};`;
        csv += `${escapeCSVField(formatDecimalToGMS(ptA.lng, 2))};`;
        csv += `${escapeCSVField(azStr)};`;
        csv += `${escapeCSVField(formatter.metric.format(dist))};`;
        csv += `${escapeCSVField(conf)}\n`;
    }

    // Informações gerais no rodapé
    csv += `\n`;
    csv += `Nome do Imovel;${escapeCSVField(nome)}\n`;
    csv += `Area (m2);${escapeCSVField(formatter.metric.format(state.currentProject.area_m2).replace(/\./g, ''))}\n`;
    csv += `Area (ha);${escapeCSVField(formatter.ha.format(state.currentProject.area_ha))}\n`;
    csv += `Perimetro (m);${escapeCSVField(formatter.metric.format(state.currentProject.perimeter_m).replace(/\./g, ''))}\n`;

    downloadBlob(csv, `${nome.replace(/\s+/g, '_')}_planilha.csv`, "text/csv;charset=utf-8;");
}

// 13. EXPORTADOR DXF (AUTOCAD)
function exportDXF() {
    if (!state.currentProject) return;

    const nome = document.getElementById("project-name-input").value || "Escola_SEMED";
    const ordered = getOrderedVerticesList();
    const names = getVertexNamesList(ordered.length);
    const N = ordered.length;

    // Cabeçalho básico DXF
    let dxf = `0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1006\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n`;

    // Desenha linhas do polígono (segmentos métricos UTM)
    for (let i = 0; i < N; i++) {
        const ptA = ordered[i];
        const nextIndex = (i + 1) % N;
        const ptB = ordered[nextIndex];

        // Linha DXF
        dxf += `0\nLINE\n8\nLOT_BOUNDARY\n`;
        dxf += `10\n${ptA.e.toFixed(3)}\n20\n${ptA.n.toFixed(3)}\n30\n0.000\n`; // Start Point
        dxf += `11\n${ptB.e.toFixed(3)}\n21\n${ptB.n.toFixed(3)}\n31\n0.000\n`; // End Point
    }

    // Desenha rótulos dos vértices
    for (let i = 0; i < N; i++) {
        const pt = ordered[i];
        const name = names[i];

        // Texto DXF
        dxf += `0\nTEXT\n8\nVERTEX_LABELS\n`;
        dxf += `10\n${(pt.e + 1).toFixed(3)}\n`; // E (deslocado +1m para não sobrepor ponto)
        dxf += `20\n${(pt.n + 1).toFixed(3)}\n`; // N
        dxf += `30\n0.000\n`;
        dxf += `40\n2.0\n`; // Altura do texto (2 metros na escala UTM)
        dxf += `1\n${name}\n`; // Conteúdo do texto
    }

    // Fim da seção de entidades e do arquivo
    dxf += `0\nENDSEC\n0\nEOF\n`;

    downloadBlob(dxf, `${nome.replace(/\s+/g, '_')}_desenho.dxf`, "application/dxf");
}

// 14. IMPRIMIR RELATÓRIO TÉCNICO FORMATADO (PDF)
function printTechnicalReport() {
    if (!state.currentProject) return;

    // Remove cabeçalho/assinaturas/memorial de impressão anteriores (se houver)
    const oldHeader = document.querySelector(".print-header");
    if (oldHeader) oldHeader.remove();
    const oldSigs = document.querySelector(".print-signatures-area");
    if (oldSigs) oldSigs.remove();
    const oldPrintMem = document.querySelector(".print-memorial");
    if (oldPrintMem) oldPrintMem.remove();

    // Cria o cabeçalho de impressão dinâmico
    const printHeader = document.createElement("div");
    printHeader.className = "print-header";
    printHeader.style.display = "none"; // Oculta na tela

    const nome = document.getElementById("project-name-input").value || "Sem Nome";
    const rotulo = document.getElementById("project-label-input").value || "NE-001";
    const endereco = document.getElementById("project-address-input").value || "Não Informado";

    printHeader.innerHTML = `
        <div class="print-header-top" style="text-align: center; border-bottom: 1.5px solid #000; padding-bottom: 6px; margin-bottom: 15px;">
            <h2 style="margin: 0; font-size: 14px; font-family: var(--font-header); font-weight: bold; text-transform: uppercase; letter-spacing: 1px; color: #000;">PREFEITURA MUNICIPAL</h2>
            <h3 style="margin: 3px 0 0 0; font-size: 11px; color: #333; font-weight: 500; text-transform: uppercase; letter-spacing: 0.5px;">Secretaria Municipal de Educação &bull; Departamento de Geoprocessamento</h3>
        </div>
        <div class="print-title" style="text-align: center; font-size: 15px; font-weight: bold; margin-bottom: 15px; text-transform: uppercase; letter-spacing: 0.5px; color: #000;">Relatório Técnico Planimétrico</div>

        <table class="print-meta-table">
            <tr>
                <td class="label-cell">Imóvel Escolar:</td>
                <td><strong>${nome}</strong></td>
                <td class="label-cell">Código / Rótulo:</td>
                <td><strong>${rotulo}</strong></td>
            </tr>
            <tr>
                <td class="label-cell">Localização:</td>
                <td>${endereco}</td>
                <td class="label-cell">Sistema Geodésico:</td>
                <td>SIRGAS 2000 (Oficial do Brasil)</td>
            </tr>
            <tr>
                <td class="label-cell">Área Total:</td>
                <td>${formatter.area.format(state.currentProject.area_m2)} m² (${formatter.ha.format(state.currentProject.area_ha)} ha)</td>
                <td class="label-cell">Perímetro Total:</td>
                <td>${formatter.metric.format(state.currentProject.perimeter_m)} m</td>
            </tr>
            <tr>
                <td class="label-cell">Projeção Cartográfica:</td>
                <td>${state.currentProject.crs_display}</td>
                <td class="label-cell">Fator de Escala K / CM:</td>
                <td>K = ${formatter.geo.format(state.currentProject.scale_factor)} | CM = ${state.currentProject.utm_central_meridian}° W</td>
            </tr>
        </table>
    `;

    // Insere no início do painel inferior (que é impresso como corpo)
    const bottomPanel = document.getElementById("bottom-panel");
    bottomPanel.insertBefore(printHeader, bottomPanel.firstChild);

    // CRÍTICO: a textarea NÃO expande para impressão — o texto excedente fica oculto
    // com barra de rolagem, fazendo "faltarem dados" no PDF. Criamos uma DIV espelho
    // com o mesmo conteúdo, que cresce naturalmente. A textarea original é ocultada
    // na impressão via CSS (.memorial-textarea { display:none } em @media print).
    const memorialText = document.getElementById("memorial-text-area").value;
    const printMemorial = document.createElement("div");
    printMemorial.className = "print-memorial";
    printMemorial.style.display = "none"; // só visível na impressão (via CSS)
    // Converte quebras de linha da textarea em HTML, escapando tags por segurança
    const escaped = memorialText
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    printMemorial.innerHTML = `<h3 class="print-memorial-title">Memorial Descritivo</h3><div class="print-memorial-body">${escaped.replace(/\n/g, "<br>")}</div>`;

    // Insere a div espelho logo após o textarea, dentro do container do memorial
    const descContainer = document.querySelector(".description-container");
    if (descContainer) {
        descContainer.appendChild(printMemorial);
    }

    // Cria as assinaturas de impressão
    const sigsArea = document.createElement("div");
    sigsArea.className = "print-signatures-area";
    sigsArea.style.display = "none";
    sigsArea.innerHTML = `
        <div class="print-signature-box">
            <strong>${nome}</strong><br>
            Secretaria Municipal de Educação
        </div>
        <div class="print-signature-box">
            <strong>Responsável Técnico</strong><br>
            Divisão de Geoprocessamento / SEMED
        </div>
    `;
    bottomPanel.appendChild(sigsArea);

    // Garante que o painel inferior não esteja colapsado e a aba do memorial esteja
    // com conteúdo pronto (não precisamos trocar de aba, pois ambas são impressas).
    const isCollapsed = bottomPanel.classList.contains("collapsed");
    if (isCollapsed) bottomPanel.classList.remove("collapsed");

    // Executa a caixa de diálogo de impressão nativa
    window.print();

    // Restaura se estava colapsado
    if (isCollapsed) bottomPanel.classList.add("collapsed");
}

// 15. FUNÇÕES UTILITÁRIAS
function clearMapLayers() {
    if (state.layers.polygon) {
        state.layers.polygon.remove();
        state.layers.polygon = null;
    }
    state.layers.verticesGroup.clearLayers();
}

function downloadBlob(content, filename, contentType) {
    const blob = new Blob([content], { type: contentType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
    }, 0);
}

function saveCurrentProjectMetadata() {
    if (!state.currentProject) return;

    // Se o projeto for manual na memória e não tiver arquivo físico associado
    if (!state.currentProject.file_name) {
        document.getElementById("save-project-modal").style.display = "flex";
        document.getElementById("modal-project-name").value = document.getElementById("project-name-input").value.trim();
        document.getElementById("modal-project-label").value = document.getElementById("project-label-input").value.trim();
        document.getElementById("modal-project-address").value = document.getElementById("project-address-input").value.trim();
        return;
    }

    const nome = document.getElementById("project-name-input").value.trim();
    const rotulo = document.getElementById("project-label-input").value.trim();
    const endereco = document.getElementById("project-address-input").value.trim();
    const art = document.getElementById("art-input").value.trim();
    const interessado = document.getElementById("interessado-input").value.trim();
    const proprietario = document.getElementById("proprietario-input").value.trim();
    const profissional = document.getElementById("profissional-input").value.trim();
    const crea = document.getElementById("crea-input").value.trim();
    const codigo_credenciado = document.getElementById("codigo-credenciado-input").value.trim();
    const municipio = document.getElementById("municipio-input").value.trim();
    const estado = document.getElementById("estado-input").value.trim();
    
    // Novos campos
    const statusProcesso = document.getElementById("status-processo-select").value;
    const prazoProcesso = document.getElementById("prazo-processo-input").value;
    const responsavelProcesso = document.getElementById("responsavel-processo-input").value.trim();

    if (!nome || !rotulo || !endereco) {
        alert("Preencha todos os campos do projeto no cabeçalho!");
        return;
    }

    if (state.demoMode) {
        // Salva localmente em memória
        const idx = state.projects.findIndex(p => p.file_name === state.currentProject.file_name);
        if (idx !== -1) {
            state.projects[idx].nome = nome;
            state.projects[idx].rotulo = rotulo;
            state.projects[idx].endereco = endereco;
            state.projects[idx].art = art;
            state.projects[idx].interessado = interessado;
            state.projects[idx].proprietario = proprietario;
            state.projects[idx].profissional = profissional;
            state.projects[idx].crea = crea;
            state.projects[idx].codigo_credenciado = codigo_credenciado;
            state.projects[idx].municipio = municipio;
            state.projects[idx].estado = estado;
            state.projects[idx].status_processo = statusProcesso;
            state.projects[idx].prazo_processo = prazoProcesso;
            state.projects[idx].responsavel_processo = responsavelProcesso;
            state.projects[idx].confrontantes = JSON.stringify(state.confrontantes);
            state.projects[idx].vertex_names = JSON.stringify(state.customVertexNames);
            
            // Atualiza o projeto atual
            state.currentProject = JSON.parse(JSON.stringify(state.projects[idx]));
            
            renderProjectsListDemo();
            initDashboardCharts();
            renderProcessesTable();
            calculateAndRenderPlanimetry();
            alert("(Modo Demonstrativo) Metadados do processo atualizados localmente na memória!");
        }
        return;
    }

    const payload = {
        file_name: state.currentProject.file_name,
        nome: nome,
        rotulo: rotulo,
        endereco: endereco,
        art: art,
        interessado: interessado,
        proprietario: proprietario,
        profissional: profissional,
        crea: crea,
        codigo_credenciado: codigo_credenciado,
        municipio: municipio,
        estado: estado,
        status_processo: statusProcesso,
        prazo_processo: prazoProcesso,
        responsavel_processo: responsavelProcesso,
        area_m2: state.currentProject.area_m2,
        perimeter_m: state.currentProject.perimeter_m,
        confrontantes: JSON.stringify(state.confrontantes),
        vertex_names: JSON.stringify(state.customVertexNames)
    };

    const saveBtn = document.getElementById("save-metadata-btn");
    const originalHtml = saveBtn.innerHTML;
    saveBtn.innerHTML = "<i class='fa-solid fa-spinner fa-spin'></i> Salvando...";
    saveBtn.disabled = true;

    fetch('/api/save_metadata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    })
    .then(res => res.json())
    .then(resData => {
        saveBtn.innerHTML = originalHtml;
        saveBtn.disabled = false;
        
        if (resData.status === "success") {
            state.currentProject.nome = nome;
            state.currentProject.rotulo = rotulo;
            state.currentProject.endereco = endereco;
            state.currentProject.art = art;
            state.currentProject.interessado = interessado;
            state.currentProject.proprietario = proprietario;
            state.currentProject.profissional = profissional;
            state.currentProject.crea = crea;
            state.currentProject.codigo_credenciado = codigo_credenciado;
            state.currentProject.municipio = municipio;
            state.currentProject.estado = estado;
            state.currentProject.status_processo = statusProcesso;
            state.currentProject.prazo_processo = prazoProcesso;
            state.currentProject.responsavel_processo = responsavelProcesso;
            state.currentProject.confrontantes = JSON.stringify(state.confrontantes);
            state.currentProject.vertex_names = JSON.stringify(state.customVertexNames);
            state.currentProject.file_name = resData.file_name;
            
            alert("Metadados históricos salvos com sucesso dentro do GeoPackage!");
            loadProjectsList(resData.file_name);
            updateLandingCounters();
        } else {
            alert("Erro ao salvar metadados: " + resData.message);
        }
    })
    .catch(err => {
        saveBtn.innerHTML = originalHtml;
        saveBtn.disabled = false;
        console.error("Erro ao salvar metadados:", err);
        alert("Erro de comunicação com o servidor.");
    });
}

function deleteProject(fileName) {
    fetch('/api/delete_project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_name: fileName })
    })
    .then(res => res.json())
    .then(data => {
        if (data.status === "success") {
            alert("Projeto excluído com sucesso!");
            
            // Se o projeto excluído era o atual, limpamos o mapa e o estado
            if (state.currentProject && state.currentProject.file_name === fileName) {
                state.currentProject = null;
                clearMapLayers();
                document.getElementById("project-name-input").value = "";
                document.getElementById("project-label-input").value = "";
                document.getElementById("project-address-input").value = "";
                
                // Reseta inputs de dados do memorial na sidebar
                document.getElementById("art-input").value = "";
                document.getElementById("interessado-input").value = "";
                document.getElementById("proprietario-input").value = "";
                document.getElementById("profissional-input").value = "";
                document.getElementById("crea-input").value = "";
                document.getElementById("codigo-credenciado-input").value = "G1P";
                document.getElementById("municipio-input").value = "";
                document.getElementById("estado-input").value = "";

                document.getElementById("memorial-text-area").value = "";
                document.querySelector("#planimetry-table tbody").innerHTML = "";
                
                // Reseta cartões de metadados
                document.getElementById("info-crs").textContent = "-";
                document.getElementById("info-utm-zone").textContent = "-";
                document.getElementById("info-convergence").textContent = "-";
                document.getElementById("info-scale-factor").textContent = "-";
                
                // Reseta resumos do rodapé
                document.getElementById("sum-area-m2").textContent = "0,00";
                document.getElementById("sum-area-ha").textContent = "0,0000";
                document.getElementById("sum-perimeter").textContent = "0,00";
            }
            
            // Recarrega a biblioteca
            loadProjectsList();
            updateLandingCounters();
        } else {
            alert("Erro ao excluir projeto: " + data.message);
        }
    })
    .catch(err => {
        console.error("Erro ao excluir projeto:", err);
        alert("Erro de comunicação com o servidor.");
    });
}

function printPlanimetricBlueprint() {
    if (!state.currentProject) return;
    openBlueprintEditor();
}

// ==========================================================================
// EDITOR DE PLANTA A4 — enquadramento interativo + geração de PDF dedicada
// ==========================================================================
let bpEditor = null; // estado isolado do editor de planta

// Extrai a convergência meridiana em GRAUS (número) a partir do projeto.
// Prioriza o campo numérico "convergence_deg" da API; se não existir, faz o parse
// da string formatada em GMS (ex: "+00° 09' 22\"" ou "-1°30'0\""). Retorna 0 se falhar.
function parseConvergenceDeg(proj) {
    if (!proj) return 0;
    if (typeof proj.convergence_deg === 'number' && !isNaN(proj.convergence_deg)) {
        return proj.convergence_deg;
    }
    const s = proj.convergence;
    if (typeof s === 'number' && !isNaN(s)) return s;
    if (typeof s !== 'string') return 0;
    // O sinal é determinado UMA vez pelo caractere inicial ("-").
    // O regex usa \d+ (sem -?), então o valor absoluto é sempre positivo.
    const sign = s.trim().startsWith('-') ? -1 : 1;
    const parts = s.match(/\d+/g);
    if (!parts || parts.length === 0) return 0;
    const d = parseFloat(parts[0]) || 0;
    const m = parseFloat(parts[1]) || 0;
    const sec = parseFloat(parts[2]) || 0;
    return sign * (d + m / 60 + sec / 3600);
}

function openBlueprintEditor() {
    const proj = state.currentProject;
    if (!proj || !state.layers.polygon) {
        alert("Carregue um lote antes de gerar a planta.");
        return;
    }

    // Reseta o estado do editor
    bpEditor = {
        map: null,
        layers: { polygon: null, vertices: null, baseLayer: null, vectorLayer: null },
        vertices: getOrderedVerticesList(),
        // convergência meridiana em GRAUS (número). Usa o campo numérico da API;
        // se não existir (projeto antigo), faz parse robusto da string GMS.
        convergence: parseConvergenceDeg(proj)
    };

    // Exibe o modal
    document.getElementById("blueprint-editor-overlay").style.display = "flex";

    // Inicializa o mapa do editor. Usa setTimeout para garantir que o #bp-map já
    // tem dimensões reais (display:flex) antes de L.map() — evita mapa cinza.
    setTimeout(() => initBlueprintMap(), 50);
}

function initBlueprintMap() {
    const proj = state.currentProject;
    const center = proj.center || [proj.vertices[0].lat, proj.vertices[0].lng];

    // Cria o mapa do editor
    bpEditor.map = L.map('bp-map', {
        center: center,
        zoom: 18,
        zoomControl: true,
        preferCanvas: false
    });

    // Camadas de base disponíveis
    bpEditor.layers.google = L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', { maxZoom: 22, attribution: '© Google' });
    bpEditor.layers.esri = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '© Esri' });

    // Base vetorial "limpa": grid branco renderizado como canvas (sem tiles externos)
    bpEditor.layers.vector = createVectorBaseLayer();

    // Desenha o polígono do lote (mesma cor/estilo do mapa principal)
    const latlngs = bpEditor.vertices.map(v => [v.lat, v.lng]);
    bpEditor.layers.polygon = L.polygon(latlngs, {
        color: '#e83e8c',
        weight: 2.5,
        fillColor: '#e83e8c',
        fillOpacity: 0.15
    }).addTo(bpEditor.map);

    // Adiciona os vértices numerados
    drawBlueprintVertices();

    // Aplica a base inicial selecionada (Vetorial por padrão)
    applyBlueprintBasemap(document.getElementById("bp-basemap-select").value);

    // Enquadra o lote
    bpEditor.map.fitBounds(bpEditor.layers.polygon.getBounds(), { padding: [40, 40], animate: false });

    // Atualiza escala + seta de norte ao mover/zoomar
    bpEditor.map.on('moveend zoomend', updateBlueprintScale);
    updateBlueprintScale();
    updateBlueprintNorthArrow();

    // Controles do toolbar
    document.getElementById("bp-basemap-select").onchange = (e) => applyBlueprintBasemap(e.target.value);
}

// Cria uma camada base "vetorial limpa": fundo branco + grade de quadrícula UTM visual.
// Não depende de tiles externos — garante planta técnica nítida e sem latência.
function createVectorBaseLayer() {
    const gridLayer = L.gridLayer({
        attribution: 'Base Vetorial',
        tileSize: 512,
        minZoom: 0,
        maxZoom: 24
    });
    gridLayer.createTile = function (coords) {
        const tile = document.createElement('canvas');
        const size = this.getTileSize();
        tile.width = size.x;
        tile.height = size.y;
        const ctx = tile.getContext('2d');
        // Fundo branco
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size.x, size.y);
        // Grade leve cinza (efeito de papel milimetrado sutil)
        ctx.strokeStyle = '#e8e8e8';
        ctx.lineWidth = 1;
        const step = 64;
        for (let x = 0; x <= size.x; x += step) {
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, size.y); ctx.stroke();
        }
        for (let y = 0; y <= size.y; y += step) {
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size.x, y); ctx.stroke();
        }
        return tile;
    };
    return gridLayer;
}

// Desenha vértices numerados do polígono no mapa do editor
function drawBlueprintVertices() {
    if (bpEditor.layers.vertices) bpEditor.map.removeLayer(bpEditor.layers.vertices);
    bpEditor.layers.vertices = L.layerGroup().addTo(bpEditor.map);
    bpEditor.vertices.forEach((v, i) => {
        L.marker([v.lat, v.lng], {
            icon: L.divIcon({
                className: 'bp-vertex-label',
                html: `<div></div>`,
                iconSize: [6, 6],
                iconAnchor: [3, 3]
            }),
            interactive: false
        }).addTo(bpEditor.layers.vertices);
    });
}

// Troca a camada de base do editor
function applyBlueprintBasemap(type) {
    // Remove base atual
    ['google', 'esri', 'vector'].forEach(k => {
        if (bpEditor.layers[k] && bpEditor.map.hasLayer(bpEditor.layers[k])) {
            bpEditor.map.removeLayer(bpEditor.layers[k]);
        }
    });
    // Adiciona a selecionada
    if (type === 'google') bpEditor.layers.google.addTo(bpEditor.map);
    else if (type === 'esri') bpEditor.layers.esri.addTo(bpEditor.map);
    else bpEditor.layers.vector.addTo(bpEditor.map);

    // Garante que o polígono + vértices fiquem acima da base
    if (bpEditor.layers.polygon) bpEditor.layers.polygon.bringToFront();
    if (bpEditor.layers.vertices) bpEditor.layers.vertices.eachLayer(m => m.setZIndexOffset(1000));
    setTimeout(() => bpEditor.map.invalidateSize(), 100);
}

// Calcula e exibe a escala aproximada (denominador) com base no zoom + latitude
function updateBlueprintScale() {
    if (!bpEditor || !bpEditor.map) return;
    const center = bpEditor.map.getCenter();
    const zoom = bpEditor.map.getZoom();
    // Resolução em metros/pixel (fórmula Web Mercator aproximada)
    const earthCircumference = 40075016.686;
    const resolution = earthCircumference * Math.cos(center.lat * Math.PI / 180) / Math.pow(2, zoom + 8);
    // Assume ~96 DPI (tela padrão): escala = resolução_m_px / 0.000264583 (m/px @ 96dpi)
    const scaleDenominator = Math.round(resolution / 0.000264583);
    // Arredonda para número "limpo" (50, 100, 200, 250, 500, 1000...)
    const niceScale = roundToNiceNumber(scaleDenominator);
    document.getElementById("bp-scale-display").textContent = `1:${niceScale.toLocaleString('pt-BR')}`;
}

function roundToNiceNumber(n) {
    if (n < 50) return 50;
    const magnitude = Math.pow(10, Math.floor(Math.log10(n)));
    const normalized = n / magnitude;
    let nice;
    if (normalized <= 1) nice = 1;
    else if (normalized <= 2) nice = 2;
    else if (normalized <= 2.5) nice = 2.5;
    else if (normalized <= 5) nice = 5;
    else nice = 10;
    return Math.round(nice * magnitude);
}

function updateBlueprintNorthArrow() {
    const svg = document.getElementById("bp-north-svg");
    if (!svg) return;
    // Convergência meridiana em graus (positiva = Q à direita do V)
    const conv = bpEditor ? (bpEditor.convergence || 0) : 0;
    // Norte Verdadeiro = Quadrícula - convergência
    const trueAngle = -conv;

    // Seta única de Norte Verdadeiro rotacionada pela convergência
    svg.innerHTML =
        renderNorthArrow(50, 55, trueAngle, '#0f1419') +
        `<text x="50" y="103" text-anchor="middle" font-size="8" font-family="Inter,sans-serif" fill="#333">δ = ${conv.toFixed(2)}°</text>`;
}

// Gera o SVG de uma seta de norte. angle em graus (0 = apontando para cima).
function renderNorthArrow(cx, cy, angle, color) {
    return `<g transform="rotate(${angle} ${cx} ${cy})">
        <polygon points="${cx},${cy - 32} ${cx - 7},${cy - 8} ${cx},${cy - 14} ${cx + 7},${cy - 8}"
                 fill="${color}" stroke="#000" stroke-width="0.5"/>
        <line x1="${cx}" y1="${cy - 14}" x2="${cx}" y2="${cy + 18}" stroke="${color}" stroke-width="1.5"/>
        <text x="${cx}" y="${cy - 36}" text-anchor="middle" font-size="11" font-weight="bold"
              font-family="Inter,sans-serif" fill="${color}">N</text>
    </g>`;
}

// Fecha o editor e limpa o mapa
function closeBlueprintEditor() {
    document.getElementById("blueprint-editor-overlay").style.display = "none";
    if (bpEditor && bpEditor.map) {
        bpEditor.map.remove();
        bpEditor.map = null;
    }
    bpEditor = null;
}

// ==========================================================================
// GERAÇÃO DO PDF DA PLANTA A4 (html2canvas + jsPDF)
// ==========================================================================
async function downloadBlueprintPDF() {
    const btn = document.getElementById("bp-download-btn");
    if (!bpEditor || !bpEditor.map) return;

    btn.classList.add("loading");
    btn.innerHTML = '<i class="fa-solid fa-circle-notch"></i> Gerando...';

    try {
        const proj = state.currentProject;
        const orientation = document.getElementById("bp-orientation-select").value;

        // 1. Captura o mapa do editor como imagem via html2canvas
        // Aguarda os tiles carregarem completamente antes da captura
        await waitForTiles(bpEditor.map, 4000);

        const mapEl = document.getElementById("bp-map");

        // Oculta temporariamente as panes de HTML/SVG do Leaflet para evitar o
        // bug de deslocamento do html2canvas (ele reposiciona elementos que usam
        // transform via CSS, como os panes internos do Leaflet).
        //   - .leaflet-marker-pane  -> marcadores (vértices)  -> redesenhados como vetor
        //   - .leaflet-overlay-pane -> SVG do polígono (lote)  -> redesenhado como vetor
        // A base (tiles) fica visível, pois é o único conteúdo que interessa na imagem.
        const panesToHide = [
            mapEl.querySelector('.leaflet-marker-pane'),
            mapEl.querySelector('.leaflet-overlay-pane')
        ];
        const paneStates = panesToHide.map(p => p ? p.style.display : null);
        panesToHide.forEach(p => { if (p) p.style.display = 'none'; });

        const canvas = await html2canvas(mapEl, {
            useCORS: true,
            allowTaint: true,
            backgroundColor: '#ffffff',
            scale: 2, // alta resolução
            logging: false
        });
        const mapImgData = canvas.toDataURL('image/png');

        // Restaura a visibilidade das panes no mapa do editor
        panesToHide.forEach((p, i) => { if (p) p.style.display = paneStates[i]; });

        // 2. Cria o documento PDF A4
        const { jsPDF } = window.jspdf;
        const pdf = new jsPDF({ orientation: orientation, unit: 'mm', format: 'a4' });
        const pageW = pdf.internal.pageSize.getWidth();
        const pageH = pdf.internal.pageSize.getHeight();
        const margin = 10;

        // 3. Título no topo
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(13);
        pdf.setTextColor(0, 0, 0);
        pdf.text('PLANTA TÉCNICA PLANIMÉTRICA', pageW / 2, margin + 5, { align: 'center' });
        pdf.setFontSize(9);
        pdf.setFont('helvetica', 'normal');
        pdf.setTextColor(80, 80, 80);
        pdf.text('Projeto Planimétrico • Secretaria Municipal de Educação', pageW / 2, margin + 10, { align: 'center' });

        // 4. Mapa centralizado
        const mapTop = margin + 14;
        const mapMaxW = pageW - margin * 2;
        const mapMaxH = pageH - mapTop - 75; // espaço para carimbo + escala + norte
        // Mantém proporção da imagem capturada
        const imgRatio = canvas.width / canvas.height;
        let mapW = mapMaxW;
        let mapH = mapW / imgRatio;
        if (mapH > mapMaxH) {
            mapH = mapMaxH;
            mapW = mapH * imgRatio;
        }
        const mapX = (pageW - mapW) / 2;
        pdf.addImage(mapImgData, 'PNG', mapX, mapTop, mapW, mapH);

        // 4.1. Desenha o polígono (lote) e os vértices (pontos + rótulos) de forma
        // vetorial nativa no PDF. Como o html2canvas desloca os elementos SVG/HTML
        // internos do Leaflet, não confiamos na imagem para o contorno do lote:
        // redesenhamos polígono e vértices com a MESMA transformação de coordenadas,
        // garantindo que fiquem perfeitamente alinhados entre si.
        const mapWidthPx = mapEl.clientWidth;
        const mapHeightPx = mapEl.clientHeight;

        // 4.1.1. Contorno do polígono do lote
        // Converte cada vértice (lat/lng) -> containerPoint (px) -> % da área do
        // mapa -> mm no PDF. A MESMA transformação é usada nos vértices abaixo,
        // garantindo alinhamento perfeito entre contorno e pontos.
        const polyPoints = bpEditor.vertices.map(v => {
            const cp = bpEditor.map.latLngToContainerPoint([v.lat, v.lng]);
            const pctX = cp.x / mapWidthPx;
            const pctY = cp.y / mapHeightPx;
            return [mapX + pctX * mapW, mapTop + pctY * mapH];
        });
        if (polyPoints.length >= 3) {
            // jsPDF.lines() usa deslocamentos relativos [dx, dy] a partir do
            // ponto inicial (polyPoints[0]); closed=true liga o último ao primeiro.
            const rel = [];
            for (let i = 1; i < polyPoints.length; i++) {
                rel.push([
                    polyPoints[i][0] - polyPoints[i - 1][0],
                    polyPoints[i][1] - polyPoints[i - 1][1]
                ]);
            }
            pdf.setFillColor(232, 62, 140); // #e83e8c (mesma cor do polígono na tela)
            pdf.setDrawColor(232, 62, 140);
            pdf.setLineWidth(0.5);
            pdf.lines(
                rel,
                polyPoints[0][0], polyPoints[0][1],
                [1, 1],
                'F',   // fill + stroke
                true   // fecha o caminho (polígono)
            );
        }

        // 4.1.2. Vértices numerados (pontos pretos)
        bpEditor.vertices.forEach((v, i) => {
            // Converte coordenada geográfica em pixel de tela no mapa do editor
            const containerPoint = bpEditor.map.latLngToContainerPoint([v.lat, v.lng]);
            const pctX = containerPoint.x / mapWidthPx;
            const pctY = containerPoint.y / mapHeightPx;

            // Mapeia para a coordenada mm correspondente no PDF
            const vPdfX = mapX + pctX * mapW;
            const vPdfY = mapTop + pctY * mapH;

            // Desenha o pequeno ponto (vértice) no PDF
            pdf.setFillColor(0, 0, 0); // preto
            pdf.setDrawColor(255, 255, 255); // borda branca
            pdf.setLineWidth(0.25);
            pdf.circle(vPdfX, vPdfY, 0.8, 'FD'); // círculo preenchido + borda
        });

        // Moldura do mapa
        pdf.setDrawColor(0, 0, 0);
        pdf.setLineWidth(0.5);
        pdf.rect(mapX, mapTop, mapW, mapH);

        // 5. Seta de norte (canto superior direito do mapa, dentro da moldura)
        drawNorthArrowOnPDF(pdf, mapX + mapW - 18, mapTop + 4, 14);

        // 6. Escala (canto inferior esquerdo do mapa)
        drawScaleOnPDF(pdf, mapX + 3, mapTop + mapH - 8, mapW);

        // 7. Carimbo técnico (parte inferior da folha)
        drawStampOnPDF(pdf, proj, pageW, pageH, margin, mapTop + mapH + 4);

        // 8. Salva o arquivo
        const fileName = `Planta_${(proj.nome || 'Lote').replace(/[^\w\- ]/g, '').trim() || 'Lote'}.pdf`;
        pdf.save(fileName);
    } catch (err) {
        console.error('Erro ao gerar PDF da planta:', err);
        alert('Erro ao gerar o PDF: ' + err.message + '\n\nDica: se estiver usando base de satélite, tente a base Vetorial Limpa, que não depende de tiles externos.');
    } finally {
        btn.classList.remove("loading");
        btn.innerHTML = '<i class="fa-solid fa-file-pdf"></i> Baixar PDF';
    }
}

// Aguarda os tiles do mapa carregarem (até maxWait ms)
function waitForTiles(map, maxWait) {
    return new Promise((resolve) => {
        const start = Date.now();
        const check = () => {
            const tiles = map.getContainer().querySelectorAll('img.leaflet-tile');
            let pending = 0;
            tiles.forEach(t => { if (!t.complete) pending++; });
            if (pending === 0 || Date.now() - start > maxWait) resolve();
            else setTimeout(check, 100);
        };
        // Dá um tempo inicial para o Leaflet disparar o carregamento
        setTimeout(check, 200);
    });
}

// Desenha a seta de norte diretamente no PDF (cantos do mapa)
function drawNorthArrowOnPDF(pdf, x, y, size) {
    const conv = bpEditor ? (bpEditor.convergence || 0) : 0;

    // Caixa branca de fundo
    pdf.setFillColor(255, 255, 255);
    pdf.rect(x - 2, y - 2, size + 4, size + 10, 'F');
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.2);
    pdf.rect(x - 2, y - 2, size + 4, size + 10);

    // Seta única de Norte Verdadeiro (preta, rotacionada por -conv)
    drawSingleArrowPDF(pdf, x + size / 2, y + size - 2, -conv, [0, 0, 0], size, '');

    // Legenda da convergência meridiana
    pdf.setFontSize(5.5);
    pdf.setTextColor(50, 50, 50);
    pdf.text(`d = ${conv.toFixed(2)}°`, x + size / 2, y + size + 6, { align: 'center' });
}

function drawSingleArrowPDF(pdf, cx, baseY, angleDeg, color, size, label) {
    // Sanitiza entradas numéricas: o jsPDF quebra com NaN (ex: se convergence for string)
    const safeAngle = (typeof angleDeg === 'number' && !isNaN(angleDeg)) ? angleDeg : 0;
    cx = (typeof cx === 'number' && !isNaN(cx)) ? cx : 0;
    baseY = (typeof baseY === 'number' && !isNaN(baseY)) ? baseY : 0;
    size = (typeof size === 'number' && !isNaN(size) && size > 0) ? size : 14;
    const rad = safeAngle * Math.PI / 180;
    // Pontos da seta em torno do centro, base em (cx, baseY), ponta para cima
    const len = size * 0.85;
    const tipX = cx + Math.sin(rad) * len;
    const tipY = baseY - Math.cos(rad) * len;

    pdf.setDrawColor(color[0], color[1], color[2]);
    pdf.setFillColor(color[0], color[1], color[2]);
    pdf.setLineWidth(0.4);
    // Haste
    pdf.line(cx, baseY, tipX, tipY);
    // Ponta (triângulo pequeno na extremidade)
    const arrowLen = size * 0.18;
    const leftX = tipX - Math.sin(rad - 0.5) * arrowLen;
    const leftY = tipY + Math.cos(rad - 0.5) * arrowLen;
    const rightX = tipX - Math.sin(rad + 0.5) * arrowLen;
    const rightY = tipY + Math.cos(rad + 0.5) * arrowLen;
    pdf.triangle(tipX, tipY, leftX, leftY, rightX, rightY, 'F');
    // Letra N na ponta
    pdf.setFontSize(7);
    pdf.setTextColor(color[0], color[1], color[2]);
    pdf.text('N', tipX + Math.sin(rad) * 2, tipY - Math.cos(rad) * 2 + 1, { align: 'center' });
}

// Desenha a escala gráfica + numérica no canto inferior do mapa
function drawScaleOnPDF(pdf, x, y, mapWidth) {
    if (!bpEditor || !bpEditor.map) return;
    const center = bpEditor.map.getCenter();
    const zoom = bpEditor.map.getZoom();
    const earthCircumference = 40075016.686;
    const resolution = earthCircumference * Math.cos(center.lat * Math.PI / 180) / Math.pow(2, zoom + 8); // m/px
    const niceScale = roundToNiceNumber(Math.round(resolution / 0.000264583));
    // A escala do PDF é aproximadamente a mesma da tela @ 96dpi
    // Barra gráfica: representa uma distância roundDistance metros
    const roundDistance = niceScale < 500 ? 10 : (niceScale < 2000 ? 50 : 100);
    // Comprimento da barra em mm: dist_m / escala_real (mm no papel)
    // escala_real: 1 mm no papel = niceScale mm no mundo → barra_mm = roundDistance*1000 / niceScale
    let barMm = (roundDistance * 1000) / niceScale;
    if (barMm < 15) barMm = 15;
    if (barMm > 40) barMm = 40;

    // Fundo branco
    pdf.setFillColor(255, 255, 255);
    pdf.rect(x - 1, y - 4, 50, 9, 'F');

    // Barra preta/branca (estilo régua)
    const segMm = barMm / 4;
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.3);
    for (let i = 0; i < 4; i++) {
        if (i % 2 === 0) pdf.setFillColor(0, 0, 0);
        else pdf.setFillColor(255, 255, 255);
        pdf.rect(x + i * segMm, y, segMm, 2, 'F');
    }
    pdf.rect(x, y, barMm, 2, 'D');

    // Texto da escala
    pdf.setFontSize(7);
    pdf.setTextColor(0, 0, 0);
    pdf.text(`0`, x, y - 0.5);
    pdf.text(`${roundDistance} m`, x + barMm, y - 0.5, { align: 'right' });
    pdf.setFontSize(8);
    pdf.setFont('helvetica', 'bold');
    pdf.text(`Escala 1:${niceScale.toLocaleString('pt-BR')}`, x, y + 6);
}

// Desenha o carimbo técnico na parte inferior da folha
function drawStampOnPDF(pdf, proj, pageW, pageH, margin, topY) {
    const stampH = 62;
    const stampW = pageW - margin * 2;
    const stampX = margin;
    let y = topY;
    // Se não couber, quebra de página
    if (y + stampH > pageH - margin) {
        pdf.addPage();
        y = margin + 5;
    }

    // Moldura externa
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(0.5);
    pdf.rect(stampX, y, stampW, stampH);

    // Colunas: divide em 4 colunas de métricas + linha de título
    const colW = stampW / 4;

    // Linha de título
    pdf.setLineWidth(0.3);
    pdf.line(stampX, y + 12, stampX + stampW, y + 12);

    pdf.setFontSize(8);
    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(0, 0, 0);
    pdf.text('PLANTA PLANIMÉTRICA VETORIAL', stampX + 2, y + 5);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6);
    pdf.setTextColor(80, 80, 80);
    pdf.text('Datum: SIRGAS 2000', stampX + 2, y + 9);

    // Função auxiliar para célula
    // Função auxiliar para célula com truncamento inteligente para evitar sobreposição nas colunas
    const cell = (cx, cy, label, value, valSize) => {
        pdf.setFontSize(5.5);
        pdf.setFont('helvetica', 'normal');
        pdf.setTextColor(80, 80, 80);
        pdf.text(label.toUpperCase(), cx + 2, cy);
        
        const size = valSize || 8.5; // Levemente reduzido para melhor acomodação
        pdf.setFontSize(size);
        pdf.setFont('helvetica', 'bold');
        pdf.setTextColor(0, 0, 0);
        
        // Trunca com reticências se o texto exceder o limite físico da coluna do carimbo no PDF
        let strVal = String(value);
        const maxW = colW - 4.5; // margem interna da célula
        if (pdf.getTextWidth(strVal) > maxW) {
            while (strVal.length > 0 && pdf.getTextWidth(strVal + '...') > maxW) {
                strVal = strVal.substring(0, strVal.length - 1);
            }
            strVal += '...';
        }
        
        pdf.text(strVal, cx + 2, cy + 5);
    };

    // Linha 1 de métricas
    const row1Y = y + 12;
    const rowH = (stampH - 12) / 3;
    // Linhas divisórias horizontais
    pdf.line(stampX, row1Y + rowH, stampX + stampW, row1Y + rowH);
    pdf.line(stampX, row1Y + rowH * 2, stampX + stampW, row1Y + rowH * 2);
    // Colunas divisórias
    for (let i = 1; i < 4; i++) {
        pdf.line(stampX + colW * i, row1Y, stampX + colW * i, y + stampH);
    }

    cell(stampX, row1Y + 4, 'Imóvel / Escola', proj.nome || '-', 9);
    cell(stampX + colW, row1Y + 4, 'Código / Rótulo', proj.rotulo || '-', 9);
    cell(stampX + colW * 2, row1Y + 4, 'Data', new Date().toLocaleDateString('pt-BR'), 9);
    cell(stampX + colW * 3, row1Y + 4, 'RT', proj.profissional || '-', 9);

    cell(stampX, row1Y + rowH + 4, 'Endereço', proj.endereco || '-', 8);
    cell(stampX + colW, row1Y + rowH + 4, 'Área', `${formatter.area.format(proj.area_m2)} m²`, 9);
    cell(stampX + colW * 2, row1Y + rowH + 4, 'Perímetro', `${formatter.metric.format(proj.perimeter_m)} m`, 9);
    cell(stampX + colW * 3, row1Y + rowH + 4, 'CREA / Cód.', `${proj.crea || '-'} / ${proj.codigo_credenciado || '-'}`, 8);

    cell(stampX, row1Y + rowH * 2 + 4, 'Fuso UTM', `Zona ${proj.utm_zone || '-'}`, 9);
    cell(stampX + colW, row1Y + rowH * 2 + 4, 'Meridiano Central', `${proj.utm_central_meridian || '-'}° WGr`, 9);
    cell(stampX + colW * 2, row1Y + rowH * 2 + 4, 'Fator K', proj.scale_factor ? proj.scale_factor.toFixed(6) : '-', 9);
    cell(stampX + colW * 3, row1Y + rowH * 2 + 4, 'Convergência', proj.convergence || '0°', 9);
}

// ==========================================================================
// MÓDULO DIDÁTICO: INSERÇÃO MANUAL DE COORDENADAS E PROJEÇÃO PLANIMÉTRICA
// ==========================================================================

function openManualCoordsModal() {
    // Exibe o modal
    document.getElementById("manual-coords-modal").style.display = "flex";
    
    // Inicializações padrão
    document.getElementById("mc-coord-type").value = "UTM";
    document.getElementById("mc-utm-settings-row").style.display = "flex";
    document.getElementById("mc-utm-zone").value = "21";
    document.getElementById("mc-utm-hemisphere").value = "S";
    document.getElementById("mc-project-name").value = "Novo Lote Manual";
    document.getElementById("mc-project-label").value = "LOTE-M1";
    document.getElementById("mc-project-address").value = "Manaus - AM";
    document.getElementById("mc-paste-textarea").value = "";
    
    // Limpa e inicializa a tabela com 3 linhas didáticas vazias
    const tbody = document.getElementById("mc-vertices-tbody");
    tbody.innerHTML = "";
    addManualCoordRow("1", "", "", "");
    addManualCoordRow("2", "", "", "");
    addManualCoordRow("3", "", "", "");
    
    // Reseta abas (Aba Colar ativa)
    switchManualCoordsTab("paste");
    
    // Bind de eventos internos do modal (garante listeners únicos)
    document.getElementById("close-manual-coords-btn").onclick = closeManualCoordsModal;
    document.getElementById("mc-cancel-btn").onclick = closeManualCoordsModal;
    
    document.getElementById("mc-tab-paste-btn").onclick = () => switchManualCoordsTab("paste");
    document.getElementById("mc-tab-table-btn").onclick = () => switchManualCoordsTab("table");
    
    document.getElementById("mc-add-row-btn").onclick = () => {
        const nextNum = tbody.querySelectorAll("tr").length + 1;
        addManualCoordRow(nextNum.toString(), "", "", "");
    };
    
    document.getElementById("mc-coord-type").onchange = (e) => {
        const type = e.target.value;
        const utmRow = document.getElementById("mc-utm-settings-row");
        const thX = document.getElementById("mc-th-x");
        const thY = document.getElementById("mc-th-y");
        
        if (type === "GEO") {
            utmRow.style.display = "none";
            thX.textContent = "Longitude (Lng)";
            thY.textContent = "Latitude (Lat)";
        } else {
            utmRow.style.display = "flex";
            thX.textContent = "Easting (X)";
            thY.textContent = "Northing (Y)";
        }
    };
    
    document.getElementById("mc-project-btn").onclick = projectManualCoordinates;
}

function closeManualCoordsModal() {
    document.getElementById("manual-coords-modal").style.display = "none";
}

function switchManualCoordsTab(tabName) {
    const pasteBtn = document.getElementById("mc-tab-paste-btn");
    const tableBtn = document.getElementById("mc-tab-table-btn");
    const pasteContent = document.getElementById("mc-tab-paste-content");
    const tableContent = document.getElementById("mc-tab-table-content");
    
    if (tabName === "paste") {
        pasteBtn.style.borderBottom = "2px solid var(--button-primary)";
        pasteBtn.style.color = "var(--text-primary)";
        pasteBtn.classList.add("active");
        
        tableBtn.style.borderBottom = "none";
        tableBtn.style.color = "var(--text-secondary)";
        tableBtn.classList.remove("active");
        
        pasteContent.style.display = "block";
        tableContent.style.display = "none";
    } else {
        tableBtn.style.borderBottom = "2px solid var(--button-primary)";
        tableBtn.style.color = "var(--text-primary)";
        tableBtn.classList.add("active");
        
        pasteBtn.style.borderBottom = "none";
        pasteBtn.style.color = "var(--text-secondary)";
        pasteBtn.classList.remove("active");
        
        tableContent.style.display = "block";
        pasteContent.style.display = "none";
    }
}

function addManualCoordRow(name, x, y, conf) {
    const tbody = document.getElementById("mc-vertices-tbody");
    const tr = document.createElement("tr");
    tr.innerHTML = `
        <td style="padding: 6px 10px;"><input type="text" class="mc-row-name" style="width: 100%; box-sizing: border-box; background: var(--bg-dark); color: #fff; border: 1px solid var(--border-color); border-radius: 4px; padding: 4px 6px;" value="${name}"></td>
        <td style="padding: 6px 10px;"><input type="text" class="mc-row-x" style="width: 100%; box-sizing: border-box; background: var(--bg-dark); color: #fff; border: 1px solid var(--border-color); border-radius: 4px; padding: 4px 6px;" value="${x}" placeholder="ex: 182390.12"></td>
        <td style="padding: 6px 10px;"><input type="text" class="mc-row-y" style="width: 100%; box-sizing: border-box; background: var(--bg-dark); color: #fff; border: 1px solid var(--border-color); border-radius: 4px; padding: 4px 6px;" value="${y}" placeholder="ex: 9682012.34"></td>
        <td style="padding: 6px 10px;"><input type="text" class="mc-row-conf" style="width: 100%; box-sizing: border-box; background: var(--bg-dark); color: #fff; border: 1px solid var(--border-color); border-radius: 4px; padding: 4px 6px;" value="${conf}" placeholder="ex: Confrontante"></td>
        <td style="padding: 6px 10px; text-align: center;"><button class="btn btn-danger btn-xs btn-delete-row" style="padding: 2px 6px;"><i class="fa-solid fa-trash"></i></button></td>
    `;
    
    // Listener do botão de lixeira da linha
    tr.querySelector(".btn-delete-row").onclick = () => {
        tr.remove();
        // Renomeia os vértices sequencialmente caso o usuário não tenha editado manualmente
        const rows = tbody.querySelectorAll("tr");
        rows.forEach((r, idx) => {
            const nameInput = r.querySelector(".mc-row-name");
            if (nameInput.value === "" || /^\d+$/.test(nameInput.value)) {
                nameInput.value = (idx + 1).toString();
            }
        });
    };
    
    tbody.appendChild(tr);
}

function projectManualCoordinates() {
    const isPasteTab = document.getElementById("mc-tab-paste-btn").classList.contains("active");
    const vertices = [];
    
    // Função para limpar pontos de milhar e formatar a vírgula decimal
    const cleanNum = (str) => {
        if (!str) return "";
        let cleaned = str.trim();
        if (cleaned.includes(',') && cleaned.includes('.')) {
            // Se tiver vírgula e ponto (ex: 170.906,09), remove todos os pontos e muda a vírgula para ponto
            cleaned = cleaned.replace(/\./g, '').replace(',', '.');
        } else if (cleaned.includes(',')) {
            // Se tiver apenas vírgula (ex: 170906,09), muda para ponto
            cleaned = cleaned.replace(',', '.');
        } else if (cleaned.includes('.') && cleaned.split('.').length > 2) {
            // Se tiver múltiplos pontos e sem vírgula (ex: 9.665.678), remove todos os pontos
            cleaned = cleaned.replace(/\./g, '');
        }
        return cleaned;
    };
    
    if (isPasteTab) {
        // Extrai da Textarea de colagem
        const text = document.getElementById("mc-paste-textarea").value.trim();
        if (!text) {
            alert("Cole os dados de coordenadas na caixa de texto.");
            return;
        }
        const lines = text.split("\n");
        lines.forEach((line, idx) => {
            line = line.trim();
            if (!line) return;
            // Ignora linhas de cabeçalho comuns
            if (line.toLowerCase().includes("easting") || line.toLowerCase().includes("latitude") || line.toLowerCase().includes("vertice") || line.toLowerCase().includes("confrontante") || line.toLowerCase().includes("northing")) {
                return;
            }
            // Divide por tabulação, ponto-e-vírgula ou múltiplos espaços (dois ou mais) para não quebrar confrontantes com vírgula
            const parts = line.split(/\t+|;+|\s{2,}/);
            if (parts.length < 3) {
                // Tenta dividir por espaço simples como fallback
                const spaceParts = line.split(/\s+/);
                if (spaceParts.length >= 3) {
                    parts.splice(0, parts.length, ...spaceParts);
                } else {
                    return; // ignora linha inválida
                }
            }
            
            const name = parts[0].trim();
            const xVal = cleanNum(parts[1]);
            const yVal = cleanNum(parts[2]);
            const x = parseFloat(xVal);
            const y = parseFloat(yVal);
            const confrontante = parts[3] ? parts.slice(3).join(" ").trim() : "";
            
            if (!isNaN(x) && !isNaN(y)) {
                vertices.push({ name, x, y, confrontante });
            }
        });
    } else {
        // Extrai da Tabela Interativa
        const rows = document.querySelectorAll("#mc-vertices-tbody tr");
        rows.forEach(row => {
            const name = row.querySelector(".mc-row-name").value.trim();
            const xVal = cleanNum(row.querySelector(".mc-row-x").value);
            const yVal = cleanNum(row.querySelector(".mc-row-y").value);
            const confrontante = row.querySelector(".mc-row-conf").value.trim();
            
            const x = parseFloat(xVal);
            const y = parseFloat(yVal);
            if (!isNaN(x) && !isNaN(y)) {
                vertices.push({ name, x, y, confrontante });
            }
        });
    }
    
    if (vertices.length < 3) {
        alert("Forneça pelo menos 3 vértices com coordenadas numéricas válidas para projetar o lote.");
        return;
    }
    
    // Prepara dados do POST
    const bodyData = {
        coordinate_type: document.getElementById("mc-coord-type").value,
        utm_zone: parseInt(document.getElementById("mc-utm-zone").value),
        utm_hemisphere: document.getElementById("mc-utm-hemisphere").value,
        nome: document.getElementById("mc-project-name").value.trim() || "Lote Inserido Manualmente",
        rotulo: document.getElementById("mc-project-label").value.trim() || "LOTE-M",
        endereco: document.getElementById("mc-project-address").value.trim() || "Não Informado",
        vertices: vertices
    };
    
    const projectBtn = document.getElementById("mc-project-btn");
    const oldHtml = projectBtn.innerHTML;
    projectBtn.disabled = true;
    projectBtn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Processando...';
    
    if (state.demoMode) {
        runLocalPlanimetryProjection(bodyData);
        projectBtn.disabled = false;
        projectBtn.innerHTML = oldHtml;
        return;
    }

    fetch('/api/project_coordinates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyData)
    })
    .then(res => res.json())
    .then(data => {
        if (data.status === "error") {
            alert("Erro ao projetar coordenadas: " + data.message);
            return;
        }
        
        // Sucesso! Atualiza o estado da aplicação com os dados projetados
        state.currentProject = data;
        state.startIndex = 0;
        state.direction = "CW";
        
        // Desmarca outros itens da lista da biblioteca
        document.querySelectorAll(".project-item").forEach(item => item.classList.remove("active"));
        
        // Injeta confrontações e nomes de vértices customizados
        state.confrontantes = JSON.parse(data.confrontantes || "[]");
        state.customVertexNames = JSON.parse(data.vertex_names || "[]");
        
        // Alimenta os inputs do topo
        document.getElementById("project-name-input").value = data.nome;
        document.getElementById("project-label-input").value = data.rotulo;
        document.getElementById("project-address-input").value = data.endereco;
        
        // Desenha no mapa e renderiza na planilha planimétrica
        drawPolygonOnMap();
        calculateAndRenderPlanimetry();
        
        // Fecha o modal
        closeManualCoordsModal();
        
        alert("Lote projetado e carregado com sucesso no mapa e na planilha planimétrica!");
    })
    .catch(err => {
        console.error("Erro na API de projeção, tentando fallback local no frontend:", err);
        if (confirm("O servidor backend está offline. Deseja realizar a projeção planimétrica de demonstração diretamente no navegador?")) {
            runLocalPlanimetryProjection(bodyData);
        } else {
            alert("Erro de comunicação com o servidor.");
        }
    })
    .finally(() => {
        projectBtn.disabled = false;
        projectBtn.innerHTML = oldHtml;
    });
}

/* ==========================================================================
   REFATORAÇÃO SPA: NAVEGAÇÃO E CONTROLE DE PROCESSOS
   ========================================================================== */

function initMainNavigation() {
    const navItems = document.querySelectorAll(".main-nav .nav-item");
    navItems.forEach(item => {
        item.addEventListener("click", () => {
            const tabId = item.getAttribute("data-tab");
            switchMainTab(tabId);
        });
    });
}

function switchMainTab(tabId) {
    document.querySelectorAll(".main-nav .nav-item").forEach(item => {
        if (item.getAttribute("data-tab") === tabId) {
            item.classList.add("active");
        } else {
            item.classList.remove("active");
        }
    });

    document.querySelectorAll(".main-content-wrapper .tab-pane").forEach(pane => {
        pane.classList.remove("active");
    });

    const activePane = document.getElementById(tabId);
    if (activePane) {
        activePane.classList.add("active");
    }

    if (tabId === "tab-webgis") {
        setTimeout(() => {
            if (state.map) state.map.invalidateSize();
        }, 100);
    } else if (tabId === "tab-dashboard") {
        setTimeout(() => {
            initDashboardCharts();
        }, 100);
    } else if (tabId === "tab-processes") {
        renderProcessesTable();
    }
}

function renderProcessesTable() {
    const tbody = document.getElementById("processes-tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    const searchInput = document.getElementById("process-search-input");
    const query = searchInput ? searchInput.value.toLowerCase() : "";
    
    const filtered = state.projects.filter(proj => {
        const nome = (proj.nome || "").toLowerCase();
        const rotulo = (proj.rotulo || "").toLowerCase();
        const profissional = (proj.profissional || "").toLowerCase();
        const responsavel = (proj.responsavel_processo || "").toLowerCase();
        return nome.includes(query) || rotulo.includes(query) || profissional.includes(query) || responsavel.includes(query);
    });

    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: var(--text-muted); padding: 24px;">Nenhum processo correspondente encontrado na biblioteca.</td></tr>`;
        return;
    }

    filtered.forEach(proj => {
        const tr = document.createElement("tr");
        
        const areaStr = proj.area_m2 ? `${formatter.area.format(proj.area_m2)} m²` : "—";
        const status = proj.status_processo || "Novo";
        const statusClass = status.toLowerCase().replace(" ", "-").normalize("NFD").replace(/[\u0300-\u036f]/g, ""); // novo, em-analise, em-campo, pendente, concluido
        
        let badgeClass = `status-badge status-${statusClass}`;
        
        let prazoHtml = "—";
        if (proj.prazo_processo) {
            const dataPrazo = new Date(proj.prazo_processo);
            const hoje = new Date();
            hoje.setHours(0,0,0,0);
            dataPrazo.setHours(0,0,0,0);
            
            const dataFormatada = proj.prazo_processo.split("-").reverse().join("/");
            if (dataPrazo < hoje && status !== "Concluído") {
                prazoHtml = `<span class="prazo-alert" title="Processo Vencido!"><i class="fa-solid fa-triangle-exclamation"></i> ${dataFormatada}</span>`;
            } else {
                prazoHtml = dataFormatada;
            }
        }

        tr.innerHTML = `
            <td style="font-weight: 600; color: #fff;">${proj.nome}</td>
            <td><code style="background: rgba(255,255,255,0.05); padding: 2px 6px; border-radius: 4px; color: var(--accent-blue);">${proj.rotulo}</code></td>
            <td>${proj.profissional || "Não Definido"}</td>
            <td>${proj.art || "—"}</td>
            <td>${areaStr}</td>
            <td><span class="${badgeClass}">${status}</span></td>
            <td>${prazoHtml}</td>
            <td style="text-align: center;">
                <button class="btn-action-view" onclick="viewProcessInWebGIS('${proj.file_name}')" title="Visualizar polígono e planimetria no WebGIS">
                    <i class="fa-solid fa-map-location-dot"></i> Ver
                </button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function viewProcessInWebGIS(fileName) {
    switchMainTab("tab-webgis");
    if (state.demoMode) {
        loadProjectGeometryDemo(fileName);
    } else {
        loadProjectGeometry(fileName);
    }
}

function cleanNumber(str) {
    if (str === null || str === undefined) return 0;
    if (typeof str === 'number') return str;
    
    let cleaned = str.toString().trim();
    cleaned = cleaned.replace(/m²|m2|ha|m/gi, '').trim();
    
    if (cleaned.includes(',') && cleaned.includes('.')) {
        cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else if (cleaned.includes(',')) {
        cleaned = cleaned.replace(',', '.');
    } else if (cleaned.includes('.') && cleaned.split('.').length > 2) {
        cleaned = cleaned.replace(/\./g, '');
    }
    
    const val = parseFloat(cleaned);
    return isNaN(val) ? 0 : val;
}

/* ==========================================================================
   REFATORAÇÃO SPA: GRAFÍCOS APACHE ECHARTS
   ========================================================================== */

let statusChartInstance = null;
let utmChartInstance = null;

function initDashboardCharts() {
    const statusDom = document.getElementById('status-chart');
    const utmDom = document.getElementById('utm-chart');
    if (!statusDom || !utmDom) return;

    if (statusChartInstance) statusChartInstance.dispose();
    if (utmChartInstance) utmChartInstance.dispose();

    statusChartInstance = echarts.init(statusDom, 'dark', { backgroundColor: 'transparent' });
    utmChartInstance = echarts.init(utmDom, 'dark', { backgroundColor: 'transparent' });

    const statusCounts = { "Novo": 0, "Em Análise": 0, "Em Campo": 0, "Pendente": 0, "Concluído": 0 };
    const utmAreas = {};

    let totalAreaHa = 0;
    let concluídosCount = 0;
    let andamentoCount = 0;

    state.projects.forEach(proj => {
        const st = proj.status_processo || "Novo";
        if (statusCounts[st] !== undefined) {
            statusCounts[st]++;
        } else {
            statusCounts[st] = 1;
        }

        if (st === "Concluído") concluídosCount++;
        else andamentoCount++;

        let zone = proj.utm_zone || "21S";
        if (!zone.endsWith("S") && !zone.endsWith("N")) {
            zone = zone + "S";
        }
        const areaHa = cleanNumber(proj.area_ha || (cleanNumber(proj.area_m2) / 10000.0));
        utmAreas[zone] = (utmAreas[zone] || 0) + areaHa;
        totalAreaHa += areaHa;
    });

    const statusData = Object.keys(statusCounts).map(key => {
        return { name: key, value: statusCounts[key] };
    });

    const utmZones = Object.keys(utmAreas);
    const utmValues = utmZones.map(z => parseFloat(utmAreas[z].toFixed(4)));

    const hasData = state.projects.length > 0;

    const statusOption = {
        tooltip: {
            trigger: 'item',
            formatter: '{b}: {c} ({d}%)'
        },
        legend: {
            orient: 'horizontal',
            bottom: '0',
            textStyle: { color: '#8b949e' }
        },
        series: [
            {
                name: 'Status',
                type: 'pie',
                radius: ['45%', '70%'],
                avoidLabelOverlap: false,
                itemStyle: {
                    borderRadius: 6,
                    borderColor: '#0d1117',
                    borderWidth: 2
                },
                label: {
                    show: false,
                    position: 'center'
                },
                emphasis: {
                    label: {
                        show: true,
                        fontSize: 14,
                        fontWeight: 'bold',
                        color: '#ffffff'
                    }
                },
                labelLine: {
                    show: false
                },
                color: ['#58a6ff', '#d29922', '#bc8cff', '#f85149', '#3fb950'],
                data: hasData ? statusData : [{ name: 'Sem Dados', value: 0 }]
            }
        ]
    };

    const utmOption = {
        tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' }
        },
        grid: {
            left: '3%',
            right: '4%',
            bottom: '10%',
            top: '5%',
            containLabel: true
        },
        xAxis: [
            {
                type: 'category',
                data: hasData ? utmZones : ['Sem Dados'],
                axisTick: { alignWithLabel: true },
                axisLabel: { color: '#8b949e' }
            }
        ],
        yAxis: [
            {
                type: 'value',
                name: 'ha',
                axisLabel: { color: '#8b949e' },
                nameTextStyle: { color: '#8b949e' },
                splitLine: { lineStyle: { color: '#21262d' } }
            }
        ],
        series: [
            {
                name: 'Área Mapeada',
                type: 'bar',
                barWidth: '40%',
                data: hasData ? utmValues : [0],
                itemStyle: {
                    color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                        { offset: 0, color: '#58a6ff' },
                        { offset: 1, color: '#1f6feb' }
                    ]),
                    borderRadius: [4, 4, 0, 0]
                }
            }
        ]
    };

    statusChartInstance.setOption(statusOption);
    utmChartInstance.setOption(utmOption);

    // Ajusta os KPIs
    document.getElementById("kpi-total-lotes").textContent = state.projects.length;
    document.getElementById("kpi-total-area").textContent = formatter.ha.format(totalAreaHa);
    document.getElementById("kpi-processos-concluidos").textContent = concluídosCount;
    document.getElementById("kpi-processos-analise").textContent = andamentoCount;

    const insightEl = document.getElementById("smart-insight-text");
    if (insightEl) {
        if (hasData) {
            const percConcluido = ((concluídosCount / state.projects.length) * 100).toFixed(1);
            let principalFuso = "21S";
            let maxArea = -1;
            Object.keys(utmAreas).forEach(z => {
                if (utmAreas[z] > maxArea) {
                    maxArea = utmAreas[z];
                    principalFuso = z;
                }
            });
            insightEl.innerHTML = `Atualmente, a rede possui <strong>${state.projects.length}</strong> escolas vetorizadas, totalizando <strong>${formatter.ha.format(totalAreaHa)} hectares</strong> mapeados. Cerca de <strong>${percConcluido}%</strong> dos processos de regularização fundiária estão concluídos, com fuso de concentração predominante em <strong>Zona ${principalFuso}</strong>.`;
        } else {
            insightEl.textContent = "Nenhum projeto espacial foi cadastrado na biblioteca. Carregue um arquivo GeoPackage ou vetorize um lote para ver análises detalhadas.";
        }
    }
}

/* ==========================================================================
   REFATORAÇÃO SPA: MODO DEMONSTRATIVO (RESILIÊNCIA E OFFLINE)
   ========================================================================== */

const mockProjectsList = [
    {
        file_name: "escola_maria_quiteria.gpkg",
        nome: "Escola Municipal Maria Quitéria",
        rotulo: "EMMQ-01",
        endereco: "Av. Constantino Nery, 123 - Centro",
        art: "AM2026-987",
        interessado: "Município de Manaus",
        proprietario: "Secretaria Municipal de Educação",
        profissional: "Eng. Roberto Souza",
        crea: "123456/D-AM",
        codigo_credenciado: "G1P",
        municipio: "Manaus",
        estado: "Amazonas",
        area_m2: 12500,
        area_ha: 1.25,
        perimeter_m: 460,
        utm_zone: "21S",
        utm_central_meridian: -57,
        convergence: "0° 12' 34\"",
        convergence_deg: 0.2094,
        scale_factor: 0.999602,
        crs_display: "SIRGAS 2000 / UTM zone 21S",
        status_processo: "Concluído",
        prazo_processo: "2026-12-31",
        responsavel_processo: "SEMED Engenharia",
        confrontantes: JSON.stringify(["Av. Constantino Nery", "Rua Silva Ramos", "Terreno Particular", "Beco do Comércio"]),
        vertex_names: JSON.stringify(["M-0001", "M-0002", "M-0003", "M-0004"]),
        vertices: [
            { id: 1, lat: -3.1251, lng: -60.0241, e: 163901.50, n: 9654101.20 },
            { id: 2, lat: -3.1258, lng: -60.0232, e: 164001.20, n: 9654023.40 },
            { id: 3, lat: -3.1265, lng: -60.0245, e: 163856.80, n: 9653945.70 },
            { id: 4, lat: -3.1257, lng: -60.0253, e: 163768.10, n: 9654034.10 }
        ]
    },
    {
        file_name: "escola_darcy_ribeiro.gpkg",
        nome: "Escola Municipal Darcy Ribeiro",
        rotulo: "EMDR-02",
        endereco: "Rua Maceió, 456 - Adrianópolis",
        art: "AM2026-654",
        interessado: "Município de Manaus",
        proprietario: "Secretaria Municipal de Educação",
        profissional: "Arq. Sandra Lima",
        crea: "654321/D-AM",
        codigo_credenciado: "G1P",
        municipio: "Manaus",
        estado: "Amazonas",
        area_m2: 8400,
        area_ha: 0.84,
        perimeter_m: 380,
        utm_zone: "21S",
        utm_central_meridian: -57,
        convergence: "0° 12' 35\"",
        convergence_deg: 0.2097,
        scale_factor: 0.999605,
        crs_display: "SIRGAS 2000 / UTM zone 21S",
        status_processo: "Em Análise",
        prazo_processo: "2026-08-15",
        responsavel_processo: "SEMED Regularização",
        confrontantes: JSON.stringify(["Rua Maceió", "Condomínio Adrianópolis", "Área Verde SEMMA", "Rua Recife"]),
        vertex_names: JSON.stringify(["M-0001", "M-0002", "M-0003", "M-0004"]),
        vertices: [
            { id: 1, lat: -3.1181, lng: -60.0101, e: 165457.00, n: 9654877.00 },
            { id: 2, lat: -3.1186, lng: -60.0094, e: 165535.00, n: 9654821.00 },
            { id: 3, lat: -3.1192, lng: -60.0104, e: 165424.00, n: 9654755.00 },
            { id: 4, lat: -3.1187, lng: -60.0111, e: 165346.00, n: 9654811.00 }
        ]
    },
    {
        file_name: "escola_paulo_freire.gpkg",
        nome: "Escola Municipal Paulo Freire",
        rotulo: "EMPF-03",
        endereco: "Av. Brasil, s/n - Compensa",
        art: "AM2026-112",
        interessado: "Município de Manaus",
        proprietario: "Secretaria Municipal de Educação",
        profissional: "Eng. Roberto Souza",
        crea: "123456/D-AM",
        codigo_credenciado: "G1P",
        municipio: "Manaus",
        estado: "Amazonas",
        area_m2: 14200,
        area_ha: 1.42,
        perimeter_m: 520,
        utm_zone: "20S",
        utm_central_meridian: -63,
        convergence: "-0° 25' 12\"",
        convergence_deg: -0.4201,
        scale_factor: 0.999615,
        crs_display: "SIRGAS 2000 / UTM zone 20S",
        status_processo: "Em Campo",
        prazo_processo: "2026-09-30",
        responsavel_processo: "SEMED Topografia",
        confrontantes: JSON.stringify(["Av. Brasil", "Rio Negro", "Terreno Particular Compensa", "Rua do Porto"]),
        vertex_names: JSON.stringify(["P-0001", "P-0002", "P-0003", "P-0004"]),
        vertices: [
            { id: 1, lat: -3.1211, lng: -60.0541, e: 827289.00, n: 9654546.00 },
            { id: 2, lat: -3.1218, lng: -60.0532, e: 827389.00, n: 9654468.00 },
            { id: 3, lat: -3.1225, lng: -60.0545, e: 827244.00, n: 9654391.00 },
            { id: 4, lat: -3.1217, lng: -60.0553, e: 827155.00, n: 9654479.00 }
        ]
    },
    {
        file_name: "cmei_sementinha_saber.gpkg",
        nome: "CMEI Sementinha do Saber",
        rotulo: "CMSS-04",
        endereco: "Rua das Flores, 789 - Flores",
        art: "AM2026-333",
        interessado: "Município de Manaus",
        proprietario: "Secretaria Municipal de Educação",
        profissional: "Eng. Carlos Ramos",
        crea: "789123/D-AM",
        codigo_credenciado: "G1P",
        municipio: "Manaus",
        estado: "Amazonas",
        area_m2: 4500,
        area_ha: 0.45,
        perimeter_m: 270,
        utm_zone: "21S",
        utm_central_meridian: -57,
        convergence: "0° 12' 31\"",
        convergence_deg: 0.2086,
        scale_factor: 0.999601,
        crs_display: "SIRGAS 2000 / UTM zone 21S",
        status_processo: "Pendente",
        prazo_processo: "2026-06-30",
        responsavel_processo: "SEMED Regularização",
        confrontantes: JSON.stringify(["Rua das Flores", "Beco Esperança", "Escola Estadual", "Igreja Batista"]),
        vertex_names: JSON.stringify(["V-0001", "V-0002", "V-0003", "V-0004"]),
        vertices: [
            { id: 1, lat: -3.0851, lng: -60.0211, e: 164235.00, n: 9658532.00 },
            { id: 2, lat: -3.0856, lng: -60.0205, e: 164302.00, n: 9658477.00 },
            { id: 3, lat: -3.0861, lng: -60.0212, e: 164224.00, n: 9658421.00 },
            { id: 4, lat: -3.0856, lng: -60.0218, e: 164157.00, n: 9658477.00 }
        ]
    },
    {
        file_name: "cmei_pintando_sete.gpkg",
        nome: "CMEI Pintando o Sete",
        rotulo: "CMPS-05",
        endereco: "Av. Djalma Batista, 1000 - Chapada",
        art: "AM2026-444",
        interessado: "Município de Manaus",
        proprietario: "Secretaria Municipal de Educação",
        profissional: "Arq. Sandra Lima",
        crea: "654321/D-AM",
        codigo_credenciado: "G1P",
        municipio: "Manaus",
        estado: "Amazonas",
        area_m2: 6100,
        area_ha: 0.61,
        perimeter_m: 320,
        utm_zone: "21S",
        utm_central_meridian: -57,
        convergence: "0° 12' 33\"",
        convergence_deg: 0.2091,
        scale_factor: 0.999603,
        crs_display: "SIRGAS 2000 / UTM zone 21S",
        status_processo: "Concluído",
        prazo_processo: "2026-07-31",
        responsavel_processo: "SEMED Engenharia",
        confrontantes: JSON.stringify(["Av. Djalma Batista", "Manaus Plaza Shopping", "Rua Pará", "Rua João Valério"]),
        vertex_names: JSON.stringify(["V-0001", "V-0002", "V-0003", "V-0004"]),
        vertices: [
            { id: 1, lat: -3.1021, lng: -60.0281, e: 163456.00, n: 9656644.00 },
            { id: 2, lat: -3.1026, lng: -60.0275, e: 163523.00, n: 9656589.00 },
            { id: 3, lat: -3.1031, lng: -60.0282, e: 163445.00, n: 9656533.00 },
            { id: 4, lat: -3.1026, lng: -60.0288, e: 163378.00, n: 9656589.00 }
        ]
    }
];

function activateDemoMode() {
    state.demoMode = true;
    state.projects = mockProjectsList;

    const sourceBadge = document.getElementById("dashboard-data-source-badge");
    if (sourceBadge) {
        sourceBadge.className = "data-badge demo";
        sourceBadge.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> Modo Demonstrativo (Offline)`;
    }

    const countLotesEl = document.getElementById("landing-count-lotes");
    if (countLotesEl) countLotesEl.textContent = state.projects.length;

    let totalArea = 0;
    state.projects.forEach(p => {
        totalArea += p.area_ha;
    });
    const countAreaEl = document.getElementById("landing-count-area");
    if (countAreaEl) countAreaEl.textContent = formatter.metric.format(totalArea);

    renderProjectsListDemo();
    loadProjectGeometryDemo(state.projects[0].file_name);

    setTimeout(() => {
        initDashboardCharts();
    }, 200);
}

function renderProjectsListDemo() {
    const listEl = document.getElementById("projects-list");
    if (!listEl) return;
    listEl.innerHTML = "";
    
    state.projects.forEach(proj => {
        const item = document.createElement("div");
        item.className = "project-item";
        item.setAttribute("data-file", proj.file_name);
        if (state.currentProject && state.currentProject.file_name === proj.file_name) {
            item.classList.add("active");
        }
        
        item.innerHTML = `
            <div class="project-item-info">
                <div class="project-item-title">${proj.nome}</div>
                <div class="project-item-desc">Rótulo: ${proj.rotulo} | ${proj.endereco}</div>
            </div>
            <div class="project-item-actions">
                <span class="project-item-type">GPKG</span>
                <button class="btn-delete-project" data-file="${proj.file_name}" title="Excluir este projeto da biblioteca">
                    <i class="fa-regular fa-trash-can"></i>
                </button>
            </div>
        `;
        
        const deleteBtn = item.querySelector(".btn-delete-project");
        deleteBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (confirm(`(Modo Demonstrativo) Deseja excluir o projeto "${proj.nome}"?`)) {
                state.projects = state.projects.filter(p => p.file_name !== proj.file_name);
                renderProjectsListDemo();
                if (state.currentProject && state.currentProject.file_name === proj.file_name) {
                    state.currentProject = null;
                    clearMapLayers();
                }
                initDashboardCharts();
                renderProcessesTable();
            }
        });
        
        item.addEventListener("click", () => {
            loadProjectGeometryDemo(proj.file_name);
        });
        
        listEl.appendChild(item);
    });
}

function loadProjectGeometryDemo(fileName) {
    document.querySelectorAll(".project-item").forEach(item => {
        if (item.getAttribute("data-file") === fileName) {
            item.classList.add("active");
        } else {
            item.classList.remove("active");
        }
    });

    const proj = state.projects.find(p => p.file_name === fileName);
    if (!proj) return;

    state.currentProject = JSON.parse(JSON.stringify(proj)); // clone profundo
    state.startIndex = 0;

    try {
        state.confrontantes = JSON.parse(state.currentProject.confrontantes || "[]");
    } catch (e) {
        state.confrontantes = [];
    }
    try {
        state.customVertexNames = JSON.parse(state.currentProject.vertex_names || "[]");
    } catch (e) {
        state.customVertexNames = [];
    }

    const nSegments = state.currentProject.vertices.length;
    if (state.confrontantes.length !== nSegments) {
        state.confrontantes = new Array(nSegments).fill("");
    }

    document.getElementById("project-name-input").value = state.currentProject.nome;
    document.getElementById("project-label-input").value = state.currentProject.rotulo;
    document.getElementById("project-address-input").value = state.currentProject.endereco;
    document.getElementById("art-input").value = state.currentProject.art || "";
    document.getElementById("interessado-input").value = state.currentProject.interessado || "";
    document.getElementById("proprietario-input").value = state.currentProject.proprietario || "";
    document.getElementById("profissional-input").value = state.currentProject.profissional || "";
    document.getElementById("crea-input").value = state.currentProject.crea || "";
    document.getElementById("codigo-credenciado-input").value = state.currentProject.codigo_credenciado || "G1P";
    document.getElementById("municipio-input").value = state.currentProject.municipio || "";
    document.getElementById("estado-input").value = state.currentProject.estado || "";
    
    const statusSel = document.getElementById("status-processo-select");
    if (statusSel) statusSel.value = state.currentProject.status_processo || "Novo";
    const prazoInp = document.getElementById("prazo-processo-input");
    if (prazoInp) prazoInp.value = state.currentProject.prazo_processo || "";
    const respInp = document.getElementById("responsavel-processo-input");
    if (respInp) respInp.value = state.currentProject.responsavel_processo || "";

    document.getElementById("info-crs").textContent = state.currentProject.crs_display;
    document.getElementById("info-utm-zone").textContent = state.currentProject.utm_zone;
    document.getElementById("info-convergence").textContent = state.currentProject.convergence;
    document.getElementById("info-scale-factor").textContent = formatter.geo.format(state.currentProject.scale_factor);

    drawPolygonOnMap();
    calculateAndRenderPlanimetry();
}

function runLocalPlanimetryProjection(bodyData) {
    // Simula a resposta planimétrica no frontend
    const isUtm = bodyData.coordinate_type === "UTM";
    const zone = bodyData.utm_zone || 21;
    const hem = bodyData.utm_hemisphere || "S";
    
    // Constrói vértices lógicos
    const vertices = bodyData.vertices.map((v, idx) => {
        let lat = 0, lng = 0, e = 0, n = 0;
        if (isUtm) {
            e = v.x;
            n = v.y;
            // Aproximação Lat/Lng para Manaus local
            const dE = e - 163901.50;
            const dN = n - 9654101.20;
            lat = -3.1251 + (dN / 111000.0);
            lng = -60.0241 + (dE / (111000.0 * Math.cos(-3.1251 * Math.PI / 180)));
        } else {
            lat = v.y;
            lng = v.x;
            // Aproximação UTM
            const dLat = lat - (-3.1251);
            const dLng = lng - (-60.0241);
            e = 163901.50 + (dLng * 111000.0 * Math.cos(-3.1251 * Math.PI / 180));
            n = 9654101.20 + (dLat * 111000.0);
        }
        return {
            id: idx + 1,
            lat: lat,
            lng: lng,
            e: e,
            n: n
        };
    });

    // Calcula área usando a fórmula do polígono (Shoelace)
    let areaSum = 0;
    let perimeterSum = 0;
    const num = vertices.length;
    for (let i = 0; i < num; i++) {
        const p1 = vertices[i];
        const p2 = vertices[(i + 1) % num];
        areaSum += (p1.e * p2.n) - (p2.e * p1.n);
        
        const dE = p2.e - p1.e;
        const dN = p2.n - p1.n;
        perimeterSum += Math.sqrt(dE*dE + dN*dN);
    }
    const area_m2 = Math.abs(areaSum) / 2.0;

    const data = {
        file_name: "projeto_virtual_" + Math.random().toString(36).substring(2, 9) + ".gpkg",
        nome: bodyData.nome,
        rotulo: bodyData.rotulo,
        endereco: bodyData.endereco,
        art: "",
        interessado: "",
        proprietario: "",
        profissional: "",
        crea: "",
        codigo_credenciado: "G1P",
        municipio: "Manaus",
        estado: "Amazonas",
        area_m2: area_m2,
        area_ha: area_m2 / 10000.0,
        perimeter_m: perimeterSum,
        utm_zone: `${zone}${hem}`,
        utm_central_meridian: (zone - 1) * 6 - 180 + 3,
        convergence: "0° 12' 30\"",
        convergence_deg: 0.2083,
        scale_factor: 0.9996,
        crs_display: `SIRGAS 2000 / UTM zone ${zone}${hem}`,
        status_processo: "Novo",
        prazo_processo: "",
        responsavel_processo: "",
        confrontantes: JSON.stringify(bodyData.vertices.map(v => v.confrontante || "")),
        vertex_names: JSON.stringify(bodyData.vertices.map(v => v.name || "")),
        vertices: vertices
    };

    state.currentProject = data;
    state.startIndex = 0;
    state.direction = "CW";
    
    // Salva na lista
    state.projects.push(data);
    
    state.confrontantes = JSON.parse(data.confrontantes);
    state.customVertexNames = JSON.parse(data.vertex_names);

    document.getElementById("project-name-input").value = data.nome;
    document.getElementById("project-label-input").value = data.rotulo;
    document.getElementById("project-address-input").value = data.endereco;

    drawPolygonOnMap();
    calculateAndRenderPlanimetry();
    closeManualCoordsModal();
    
    if (state.demoMode) {
        renderProjectsListDemo();
        initDashboardCharts();
        renderProcessesTable();
    }
    
    alert("(Modo Demonstrativo) Lote projetado localmente e carregado com sucesso!");
}
