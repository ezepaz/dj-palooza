import csv

with open("setlist.csv", "r", encoding="utf-8") as f:
    lines = f.read().splitlines()

reader = csv.reader(lines)
header = next(reader)

new_rows = [header]
for row in reader:
    if len(row) > 2:
        tipo = row[2].strip()
        if tipo == "Textura":
            row[2] = "Cimiento"
        elif tipo == "Cimiento":
            row[2] = "Textura"
    new_rows.append(row)

with open("setlist.csv", "w", encoding="utf-8", newline="") as f:
    writer = csv.writer(f)
    writer.writerows(new_rows)
print("[+] Labels swapped successfully.")
