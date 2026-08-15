import csv
import re
import os
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether
from reportlab.pdfgen import canvas

# Custom Canvas for Page Numbers & Running Headers
class NumberedCanvas(canvas.Canvas):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_page_states = []

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        num_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self.draw_page_decorations(num_pages)
            super().showPage()
        super().save()

    def draw_page_decorations(self, page_count):
        self.saveState()
        self.setFont("Helvetica-Bold", 8)
        self.setFillColor(colors.HexColor("#4b5563"))
        
        # Header
        self.drawString(54, 750, "DJ PALOOZA — GUÍA DE TABLATURAS EN VIVO & TIMESTAMPS DEL MIX GIGANTE")
        self.setStrokeColor(colors.HexColor("#e5e7eb"))
        self.setLineWidth(0.5)
        self.line(54, 742, letter[0] - 54, 742)
        
        # Footer
        self.line(54, 45, letter[0] - 54, 45)
        self.setFont("Helvetica", 9)
        self.drawString(54, 32, "Show en Vivo — Automix Engine & Bass Deck")
        page_str = f"Página {self._pageNumber} de {page_count}"
        self.drawRightString(letter[0] - 54, 32, page_str)
        self.restoreState()

def extract_tabs_from_app_js():
    if not os.path.exists("app.js"):
        return {}
    with open("app.js", "r", encoding="utf-8") as f:
        content = f.read()
    
    # Extraer BASS_TABS_DATABASE
    match = re.search(r'const BASS_TABS_DATABASE = (\{.*?\});\s*//\s*App State', content, re.DOTALL)
    if not match:
        match = re.search(r'const BASS_TABS_DATABASE = (\{.*?\});', content, re.DOTALL)
    
    if match:
        import json
        js_obj = match.group(1)
        try:
            return json.loads(js_obj)
        except Exception as e:
            print(f"[!] Error leyendo JSON desde app.js: {e}")
            return {}
    return {}

def format_time_ms(ms):
    total_sec = int(ms / 1000)
    hrs = total_sec // 3600
    mins = (total_sec % 3600) // 60
    secs = total_sec % 60
    if hrs > 0:
        return f"{hrs:02d}:{mins:02d}:{secs:02d}"
    return f"{mins:02d}:{secs:02d}"

def build_pdf():
    print("[*] Leyendo setlist.csv y calculando timestamps exactos del Mix Continuo...")
    
    tracks = []
    with open("setlist.csv", "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            tracks.append(row)
            
    tabs_db = extract_tabs_from_app_js()
    
    # Calcular tiempos de inicio de cada tema
    current_mix_len_ms = 0
    timestamps = [] # list of (start_ms, end_ms, start_str)
    
    for i, track in enumerate(tracks):
        try:
            bpm = float(track["BPM"]) if track["BPM"] else 120.0
            entry_bar = int(track["Entrada"]) if track["Entrada"] else 1
            exit_bar = int(track["Salida"]) if track["Salida"] else 64
        except ValueError:
            bpm, entry_bar, exit_bar = 120.0, 1, 64
            
        inpoint_ms = max(0, (entry_bar - 1) * 4 * (60000.0 / bpm))
        outpoint_ms = (exit_bar - 1) * 4 * (60000.0 / bpm)
        segment_len_ms = max(0, outpoint_ms - inpoint_ms)
        
        if i == 0:
            start_ms = 0
            current_mix_len_ms = segment_len_ms
        else:
            cf = int(4 * (60000.0 / bpm))
            cf = min(cf, current_mix_len_ms, segment_len_ms)
            start_ms = current_mix_len_ms - cf
            current_mix_len_ms = start_ms + segment_len_ms
            
        timestamps.append({
            "start_ms": start_ms,
            "end_ms": current_mix_len_ms,
            "start_str": format_time_ms(start_ms)
        })
        
    # Crear documento PDF
    pdf_path = r"C:\Users\Big\Desktop\DJ_Palooza_Tabs_Guia_Mix.pdf"
    doc = SimpleDocTemplate(
        pdf_path,
        pagesize=letter,
        leftMargin=54,
        rightMargin=54,
        topMargin=60,
        bottomMargin=54
    )
    
    styles = getSampleStyleSheet()
    
    # Estilos personalizados
    style_title = ParagraphStyle(
        'DocTitle',
        parent=styles['Heading1'],
        fontName='Helvetica-Bold',
        fontSize=20,
        leading=24,
        textColor=colors.HexColor('#111827'),
        spaceAfter=15,
        alignment=1 # Centrado
    )
    
    style_subtitle = ParagraphStyle(
        'DocSubTitle',
        parent=styles['Normal'],
        fontName='Helvetica',
        fontSize=11,
        leading=15,
        textColor=colors.HexColor('#4b5563'),
        spaceAfter=25,
        alignment=1
    )
    
    style_h1 = ParagraphStyle(
        'TrackH1',
        parent=styles['Heading2'],
        fontName='Helvetica-Bold',
        fontSize=14,
        leading=18,
        textColor=colors.HexColor('#1e1b4b'),
        spaceAfter=8
    )
    
    style_meta = ParagraphStyle(
        'TrackMeta',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=10,
        leading=14,
        textColor=colors.HexColor('#047857'), # Verde oscuro
        spaceAfter=8
    )
    
    style_notes = ParagraphStyle(
        'TrackNotes',
        parent=styles['Normal'],
        fontName='Helvetica-Oblique',
        fontSize=9.5,
        leading=13.5,
        textColor=colors.HexColor('#374151'),
        spaceAfter=12
    )
    
    style_tab_sec = ParagraphStyle(
        'TabSection',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=9.5,
        leading=13,
        textColor=colors.HexColor('#4f46e5'), # Indigo
        spaceAfter=4,
        spaceBefore=6
    )
    
    style_tab_code = ParagraphStyle(
        'TabCode',
        parent=styles['Code'],
        fontName='Courier-Bold',
        fontSize=9,
        leading=11.5,
        textColor=colors.HexColor('#1f2937'),
        spaceAfter=8
    )
    
    style_next_box = ParagraphStyle(
        'NextBox',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=10,
        leading=14,
        textColor=colors.HexColor('#b91c1c'), # Rojo destacado
        spaceAfter=15,
        spaceBefore=10
    )

    story = []
    
    # Portada / Título
    story.append(Paragraph("🎸 DJ PALOOZA — GUÍA MAESTRA DE TABLATURAS Y TIMESTAMPS EN VIVO", style_title))
    story.append(Paragraph(
        f"Esta guía relaciona las <b>{len(tracks)} canciones</b> con su minuto exacto de inicio dentro del archivo "
        f"<b>DJ_Palooza_Mix_Completo.mp3</b> para que sepas cuándo cambiar de página y cómo tocar el bajo sin interrupciones.<br/>"
        f"<b>Duración Total Estimada:</b> {format_time_ms(timestamps[-1]['end_ms'])}",
        style_subtitle
    ))
    
    # Tabla Índice Maestro
    story.append(Paragraph("<b>ÍNDICE RÁPIDO DE INICIO EN EL MIX CONTINUO</b>", ParagraphStyle('IndexH', fontName='Helvetica-Bold', fontSize=12, spaceAfter=8)))
    
    table_data = [["#", "Título de la Pista", "Artista", "BPM / Clave", "Inicio en Mix"]]
    for i, track in enumerate(tracks):
        t_title = track["Track"]
        if len(t_title) > 35:
            t_title = t_title[:33] + "..."
        t_artist = track["Artista"]
        if len(t_artist) > 20:
            t_artist = t_artist[:18] + "..."
        table_data.append([
            f"{i+1:02d}",
            t_title,
            t_artist,
            f"{track['BPM']} | {track['Clave Armónica']}",
            timestamps[i]["start_str"]
        ])
        
    index_table = Table(table_data, colWidths=[25, 200, 110, 80, 85])
    index_table.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,0), colors.HexColor('#1e1b4b')),
        ('TEXTCOLOR', (0,0), (-1,0), colors.white),
        ('FONTNAME', (0,0), (-1,0), 'Helvetica-Bold'),
        ('FONTSIZE', (0,0), (-1,0), 9),
        ('BOTTOMPADDING', (0,0), (-1,0), 6),
        ('TOPPADDING', (0,0), (-1,0), 6),
        ('ALIGN', (0,0), (0,-1), 'CENTER'),
        ('ALIGN', (4,0), (4,-1), 'CENTER'),
        ('FONTNAME', (0,1), (-1,-1), 'Helvetica'),
        ('FONTSIZE', (0,1), (-1,-1), 8.5),
        ('ROWBACKGROUNDS', (0,1), (-1,-1), [colors.white, colors.HexColor('#f9fafb')]),
        ('GRID', (0,0), (-1,-1), 0.5, colors.HexColor('#e5e7eb')),
        ('VALIGN', (0,0), (-1,-1), 'MIDDLE'),
    ]))
    story.append(index_table)
    story.append(PageBreak())
    
    # Sección por Pista
    for i, track in enumerate(tracks):
        elements = []
        
        t_name = track["Track"]
        t_artist = track["Artista"]
        t_key = track.get("Clave Armónica", "Gm")
        t_bpm = track.get("BPM", "120")
        t_in = track.get("Entrada", "1")
        t_out = track.get("Salida", "64")
        t_notes = track.get("Notas Teatrales/Visuales", "")
        start_str = timestamps[i]["start_str"]
        
        # Siguiente tema info
        if i + 1 < len(tracks):
            next_t = tracks[i+1]
            next_name = next_t["Track"]
            next_start = timestamps[i+1]["start_str"]
            next_box_txt = f"⏭️ <b>ATENCIÓN - PASAR A LA SIGUIENTE HOJA:</b> El Tema #{i+2:02d} (<i>{next_name}</i>) inicia en el minuto <b>{next_start}</b>."
        else:
            next_box_txt = "🏁 <b>FIN DEL SHOW:</b> ¡Has completado los 50 temas del DJ Palooza Mix!"
            
        elements.append(Paragraph(f"<b>Pista #{i+1:02d}:</b> {t_name} — <i>{t_artist}</i>", style_h1))
        
        meta_txt = f"⏱️ <b>INICIO EXACTO EN MIX:</b> <font color='#b91c1c' size=11><b>{start_str}</b></font> &nbsp;|&nbsp; ⚡ <b>BPM:</b> {t_bpm} &nbsp;|&nbsp; 🎹 <b>Clave:</b> {t_key} &nbsp;|&nbsp; 🎚️ <b>Compás:</b> IN {t_in} - OUT {t_out}"
        elements.append(Paragraph(meta_txt, style_meta))
        
        if t_notes:
            elements.append(Paragraph(f"<b>🎭 Notas Teatrales / Visuales:</b> {t_notes}", style_notes))
            
        # Buscar tablaturas en BASS_TABS_DATABASE
        lookup_key = t_name.lower().strip()
        tabs = tabs_db.get(lookup_key, [])
        if not tabs:
            # Fallback por coincidencia parcial si es necesario
            for k, v in tabs_db.items():
                if k in lookup_key or lookup_key in k:
                    tabs = v
                    break
                    
        if tabs:
            for tab_item in tabs:
                sec_title = tab_item.get("section", "GROOVE BAJO")
                sec_time = tab_item.get("time", 0)
                sec_time_str = format_time_ms(sec_time * 1000)
                
                elements.append(Paragraph(f"🎸 <b>{sec_title}</b> (Marca de tiempo en pista: +{sec_time_str} / Seg de pista: {sec_time}s):", style_tab_sec))
                
                # Formatear tablatura monospace con saltos
                tab_text = tab_item.get("text", "")
                tab_lines = tab_text.split("\n")
                tab_html = "<br/>".join([line.replace(" ", "&nbsp;") for line in tab_lines])
                elements.append(Paragraph(f"<b>{tab_html}</b>", style_tab_code))
        else:
            elements.append(Paragraph("<i>No hay tablatura específica en BD para esta pista. Toca las fundamentales de la clave armónica.</i>", style_notes))
            
        elements.append(Spacer(1, 4))
        
        # Caja de alerta para pasar a la siguiente hoja
        next_table = Table([[Paragraph(next_box_txt, style_next_box)]], colWidths=[letter[0] - 108])
        next_table.setStyle(TableStyle([
            ('BACKGROUND', (0,0), (-1,-1), colors.HexColor('#fef2f2')),
            ('BOX', (0,0), (-1,-1), 1, colors.HexColor('#f87171')),
            ('TOPPADDING', (0,0), (-1,-1), 8),
            ('BOTTOMPADDING', (0,0), (-1,-1), 8),
            ('LEFTPADDING', (0,0), (-1,-1), 12),
            ('RIGHTPADDING', (0,0), (-1,-1), 12),
        ]))
        elements.append(next_table)
        elements.append(Spacer(1, 15))
        
        # Agrupar el bloque si cabe o insertar salto de página (cada 2 temas o cada 1 tema si es muy largo)
        story.append(KeepTogether(elements))
        if (i + 1) % 2 == 0 or i == 0: # Saltos organizados para no saturar
            story.append(PageBreak())
            
    doc.build(story, canvasmaker=NumberedCanvas)
    print(f"[+] ¡PDF generado exitosamente con índice y marcas de tiempo! -> {pdf_path}")

if __name__ == "__main__":
    build_pdf()
