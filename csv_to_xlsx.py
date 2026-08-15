import csv
import openpyxl
from openpyxl.styles import Font, Alignment, PatternFill
from openpyxl.utils import get_column_letter

def convert():
    csv_file = "setlist.csv"
    xlsx_file = "C:/Users/Big/Desktop/setlist.xlsx"
    
    # Create workbook and select active worksheet
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Setlist DJ"
    
    # Enable grid lines visibility
    ws.views.sheetView[0].showGridLines = True
    
    # Read CSV and write to Worksheet
    with open(csv_file, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        for row_idx, row in enumerate(reader, 1):
            for col_idx, value in enumerate(row, 1):
                # Try to convert numeric values to ints/floats for Excel formulas
                try:
                    if value.strip().isdigit():
                        val = int(value)
                    else:
                        val = float(value)
                except ValueError:
                    val = value
                    
                cell = ws.cell(row=row_idx, column=col_idx, value=val)
                
                # Default alignment
                if isinstance(val, (int, float)):
                    cell.alignment = Alignment(horizontal="right")
                else:
                    cell.alignment = Alignment(horizontal="left")

    # Format header row
    header_fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    header_alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    
    ws.row_dimensions[1].height = 28
    
    for col_idx in range(1, ws.max_column + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_alignment
        
    # Auto-adjust column widths
    for col in ws.columns:
        max_len = 0
        col_letter = get_column_letter(col[0].column)
        
        # Don't size too wide based on headers or long notes
        for cell in col:
            val_str = str(cell.value or '')
            if cell.row == 1:
                # Headers get some padding
                max_len = max(max_len, len(val_str) + 4)
            elif col_letter == 'I': # Column I (Notes)
                # Cap notes column width to 40 characters and enable wrapping
                max_len = max(max_len, 20)
                cell.alignment = Alignment(wrap_text=True, vertical="top")
            else:
                max_len = max(max_len, len(val_str))
                
        # Set width with minimum of 10 and max of 50
        ws.column_dimensions[col_letter].width = min(max(max_len + 3, 10), 50)

    # Style all rows slightly
    for row in range(2, ws.max_row + 1):
        ws.row_dimensions[row].height = 20
        for col in range(1, ws.max_column + 1):
            cell = ws.cell(row=row, column=col)
            # Add thin borders for table layout
            cell.font = Font(name="Calibri", size=10)

    # Save workbook
    wb.save(xlsx_file)
    print(f"[+] Excel file saved successfully at: {xlsx_file}")

if __name__ == "__main__":
    convert()
