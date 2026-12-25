using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Logic;

/// <summary>What a tile knows of a template before its picture is there: the colour one remembers of it (the swatch of a variant) and the proportions of the picture (of a folded card: its front).</summary>
public sealed record TemplateLook(string? Colour, double Ratio);

/// <summary>
/// The looks of templates, read from their documents (docs/PLAN-TEMPLATES.md section 2: the swatches of the variants). A document costs a query and a parse, so the look is kept in memory by design and
/// revision: after the first visit of the gallery nothing is read any more, and a template that was changed is read again. Nothing is stored in the database: the look is a guess that may get better.
/// </summary>
public static class TemplateLooks
{
    private const int MaxKept = 20_000;

    private static readonly ConcurrentDictionary<long, (int Revision, TemplateLook Look)> Kept = new();

    /// <summary>The rows with <see cref="DesignRow.Colour"/> and <see cref="DesignRow.Ratio"/>, in their order. The person may see the rows (they come from a query of the person).</summary>
    public static async Task<List<DesignRow>> FillAsync(Biz biz, IReadOnlyCollection<DesignRow> rows)
    {
        var missing = rows.Where(r => !Kept.TryGetValue(r.Id, out var k) || k.Revision != r.Revision).Select(r => r.Id).Distinct().ToList();
        if (missing.Count > 0)
        {
            if (Kept.Count > MaxKept)
            {
                Kept.Clear();
            }

            foreach (var d in await biz.Db.Design.AsNoTracking().Where(d => missing.Contains(d.Id)).Select(d => new { d.Id, d.Revision, d.DocumentJson }).ToListAsync())
            {
                Kept[d.Id] = (d.Revision, Read(d.DocumentJson));
            }
        }

        return [.. rows.Select(r => Kept.TryGetValue(r.Id, out var k) ? r with { Colour = k.Look.Colour, Ratio = k.Look.Ratio } : r)];
    }

    /// <summary>
    /// The look of a document: every colour of the first page (of a folded card: of its front) with the area it covers; the winner is large AND strong. A pale paper colour only wins when there is nothing else,
    /// else all the swatches of a family would be the same cream. A picture says nothing here (its colours are not in the document), except a piece of the Deko pack in one colour (<see cref="DekoInks"/>).
    /// </summary>
    public static TemplateLook Read(string? documentJson)
    {
        try
        {
            using var json = JsonDocument.Parse(documentJson ?? "{}");
            var doc = json.RootElement;
            var (width, height) = (Number(doc, "width", 0), Number(doc, "height", 0));
            if (width <= 0 || height <= 0)
            {
                return new TemplateLook(null, 1);
            }

            // the same part as DtEngine.previewArea(doc, 'front')
            var fold = Text(doc, "fold");
            var front = fold switch
            {
                "vertical" => new Box(width / 2, 0, width / 2, height),
                "horizontal" => new Box(0, height / 2, width, height / 2),
                _ => new Box(0, 0, width, height),
            };
            var areas = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            if (doc.TryGetProperty("pages", out var pages) && pages.ValueKind == JsonValueKind.Array && pages.GetArrayLength() > 0)
            {
                var page = pages[0];
                if (page.TryGetProperty("background", out var background))
                {
                    AddPaint(areas, background, 1);
                }

                if (page.TryGetProperty("elements", out var elements))
                {
                    AddElements(areas, elements, front, 1);
                }
            }

            var best = areas.Select(a => (Colour: a.Key, Score: Score(a.Key, a.Value))).OrderByDescending(a => a.Score).ThenBy(a => a.Colour, StringComparer.Ordinal).FirstOrDefault();
            return new TemplateLook(best.Score > 0 ? best.Colour.ToLowerInvariant() : null, Math.Round(front.W / front.H, 4));
        }
        catch (JsonException)
        {
            return new TemplateLook(null, 1);
        }
    }

    private readonly record struct Box(double X, double Y, double W, double H);

    /// <summary>
    /// The colours of the Deko pieces that are drawn in one colour: the end of the key says which (deko-rahmen-doppellinie-hoch-gold; the values are the ones of tools/deko/lib.js). "weiss" is missing on
    /// purpose: white decoration lies on a ground that has the colour.
    /// </summary>
    private static readonly Dictionary<string, string> DekoInks = new(StringComparer.Ordinal)
    {
        ["gold"] = "#c9a04e", ["rose"] = "#c98686", ["salbei"] = "#6f8f75", ["navy"] = "#1f2f5c", ["schwarz"] = "#1c1c1c", ["tanne"] = "#2b5a40", ["bordeaux"] = "#8a2a3a", ["silber"] = "#a9b0b8", ["rot"] = "#c62f3b",
    };

    private static void AddElements(Dictionary<string, double> areas, JsonElement elements, Box front, double opacity)
    {
        if (elements.ValueKind != JsonValueKind.Array)
        {
            return;
        }

        foreach (var e in elements.EnumerateArray())
        {
            if (e.ValueKind != JsonValueKind.Object || (e.TryGetProperty("hidden", out var hidden) && hidden.ValueKind == JsonValueKind.True))
            {
                continue;
            }

            var shown = opacity * Number(e, "opacity", 1);
            if (e.TryGetProperty("children", out var children))
            {
                AddElements(areas, children, front, shown);
                continue;
            }

            var (x, y, w, h) = (Number(e, "x", 0), Number(e, "y", 0), Number(e, "w", 0), Number(e, "h", 0));
            var share = Math.Max(0, Math.Min(x + w, front.X + front.W) - Math.Max(x, front.X)) * Math.Max(0, Math.Min(y + h, front.Y + front.H) - Math.Max(y, front.Y)) / (front.W * front.H) * shown;
            if (share <= 0)
            {
                continue;
            }

            switch (Text(e, "type"))
            {
                case "shape":
                    AddPaint(areas, e.TryGetProperty("fill", out var fill) ? fill : default, share);
                    AddPaint(areas, e.TryGetProperty("stroke", out var stroke) ? stroke : default, share * 0.05);
                    break;
                case "text":
                    // the ink of a line of text is about a third of its box
                    AddPaint(areas, e.TryGetProperty("color", out var ink) ? ink : default, share * (IsPlainInk(ink) ? 0.02 : 0.35));
                    AddPaint(areas, e.TryGetProperty("background", out var plate) ? plate : default, share);
                    break;
                case "image":
                    // a frame or a wreath covers a tenth of its box at most
                    if (e.TryGetProperty("source", out var source) && source.ValueKind == JsonValueKind.Object && Text(source, "asset") is { } key && key.StartsWith("deko-", StringComparison.Ordinal) && DekoInks.TryGetValue(key[(key.LastIndexOf('-') + 1)..], out var deko))
                    {
                        areas[deko] = areas.GetValueOrDefault(deko) + (share * 0.1);
                    }

                    break;
                case "icon":
                    AddPaint(areas, e.TryGetProperty("color", out var colour) ? colour : default, share * 0.4);
                    break;
            }
        }
    }

    /// <summary>A paint is a colour, a gradient ({ stops }) or an object that holds one of them ({ color, gradient }: the background of a page, the plate of a text).</summary>
    private static void AddPaint(Dictionary<string, double> areas, JsonElement paint, double share)
    {
        if (paint.ValueKind == JsonValueKind.String)
        {
            if (paint.GetString() is { Length: 7 } hex && hex[0] == '#' && int.TryParse(hex.AsSpan(1), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out _))
            {
                areas[hex] = areas.GetValueOrDefault(hex) + share;
            }

            return;
        }

        if (paint.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        if (paint.TryGetProperty("stops", out var stops) && stops.ValueKind == JsonValueKind.Array && stops.GetArrayLength() > 0)
        {
            foreach (var stop in stops.EnumerateArray().Where(s => s.ValueKind == JsonValueKind.Object))
            {
                AddPaint(areas, stop.TryGetProperty("color", out var c) ? c : default, share / stops.GetArrayLength());
            }

            return;
        }

        if (paint.TryGetProperty("gradient", out var gradient) && gradient.ValueKind == JsonValueKind.Object)
        {
            AddPaint(areas, gradient, share);
        }
        else if (paint.TryGetProperty("color", out var colour))
        {
            AddPaint(areas, colour, share);
        }
    }

    /// <summary>Nearly black: most templates write in it, so it says nothing about a variant (three swatches of a wedding card would all be the same dark grey).</summary>
    private static bool IsPlainInk(JsonElement paint)
        => paint.ValueKind == JsonValueKind.String && paint.GetString() is { Length: 7 } hex && hex[0] == '#' && int.TryParse(hex.AsSpan(1), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out _)
           && Measure(hex) is { Chroma: < 0.18, Light: < 0.35 };

    private static (double Chroma, double Light) Measure(string hex)
    {
        var (r, g, b) = (Convert.ToInt32(hex.Substring(1, 2), 16) / 255.0, Convert.ToInt32(hex.Substring(3, 2), 16) / 255.0, Convert.ToInt32(hex.Substring(5, 2), 16) / 255.0);
        return (Math.Max(r, Math.Max(g, b)) - Math.Min(r, Math.Min(g, b)), (0.2126 * r) + (0.7152 * g) + (0.0722 * b));
    }

    private static double Score(string hex, double share)
    {
        var (chroma, light) = Measure(hex);
        var strength = 0.06 + chroma + (light < 0.35 ? 0.35 - light : 0);
        return Math.Pow(Math.Min(1, share), 0.6) * strength * (light > 0.82 && chroma < 0.35 ? 0.15 : 1);
    }

    private static double Number(JsonElement e, string name, double fallback) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : fallback;

    private static string? Text(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
}
