using System.Net;
using MatCan.Logic;
using Microsoft.AspNetCore.Html;

namespace MatCan.UiKit;

/// <summary>The small pieces of markup that the library pages share: thumbnails of media and designs, the specimen of a font.</summary>
public static class LibraryUi
{
    private static string E(string? text) => WebUtility.HtmlEncode(text ?? "");

    /// <summary>The picture of an asset at a small size (a table cell, a tile).</summary>
    public static IHtmlContent AssetThumb(AssetRow asset, string size = "sm")
        => new HtmlString($"<span class=\"dt-thumb dt-thumb--{size}\"><img src=\"{E(asset.Url)}\" alt=\"\" loading=\"lazy\" decoding=\"async\" /></span>");

    /// <summary>A name with a thumbnail before it, for a table cell. The key of the image is not shown: it matters in data lists only and stands on its page.</summary>
    public static IHtmlContent AssetCell(AssetRow asset, string href)
        => new HtmlString($"<span class=\"dt-assetcell\">{AssetThumb(asset).ToHtml()}<span class=\"dt-assetcell__text\"><a href=\"{E(href)}\">{E(asset.Name)}</a></span></span>");

    /// <summary>The ground a drawing in one colour is seen on (assets.css): a white one needs a dark ground, a black or dark one a light ground also in the dark look. Nothing for the others.</summary>
    public static string Ground(string? colour) => colour switch
    {
        "Weiß" => "dt-ground--dark",
        "Schwarz" or "Navy" or "Tanne" or "Bordeaux" => "dt-ground--light",
        _ => "",
    };

    /// <summary>How many colours of a motif a tile shows; the rest is a number.</summary>
    private const int ShownSwatches = 5;

    /// <summary>The colours of a motif as small dots ("+3" for the rest); nothing for a motif with one colour. The dots are pictures: the names are read out once, together.</summary>
    public static IHtmlContent Swatches(AssetMotif motif)
    {
        var colours = motif.Variants.Select(v => v.Colour).OfType<string>().Distinct().ToList();
        if (colours.Count < 2)
        {
            return HtmlString.Empty;
        }

        var dots = string.Concat(colours.Take(ShownSwatches).Select(c => $"<span class=\"dt-swatch dt-swatch--{AssetMotifs.Colours[c]}\" aria-hidden=\"true\"></span>"));
        var rest = colours.Count > ShownSwatches ? $"<span class=\"dt-swatches__more\" aria-hidden=\"true\">+{colours.Count - ShownSwatches}</span>" : "";
        return new HtmlString($"<span class=\"dt-swatches\" title=\"{E(string.Join(", ", colours))}\">{dots}{rest}<span class=\"mat-sr-only\">Farben: {E(string.Join(", ", colours))}</span></span>");
    }

    /// <summary>
    /// The picture of a design: the thumbnail the designer saved, or (without one) a box that the script draws with the render engine
    /// (<c>data-dt-preview</c> and the id of the design; see library.js).
    /// </summary>
    public static IHtmlContent DesignThumb(DesignRow design)
    {
        var url = design.ThumbnailUrl;
        return new HtmlString(url is null
            ? $"<span class=\"dt-designthumb\" data-dt-preview=\"{design.Id}\" data-dt-preview-url=\"/api/designs/{design.Id}\" aria-hidden=\"true\"></span>"
            : $"<span class=\"dt-designthumb\"><img src=\"{E(url)}\" alt=\"\" loading=\"lazy\" decoding=\"async\" /></span>");
    }

    /// <summary>How many swatches a tile of a template shows: all of them up to this number, else one less and "+N".</summary>
    private const int TileSwatches = 5;

    /// <summary>
    /// The variants a tile of a template shows as swatches, and how many more there are. The one the picture shows is always among them (a search may have found the twelfth). js/template-preview.js does the
    /// same for the gallery (swatchesOf).
    /// </summary>
    public static (IReadOnlyList<DesignRow> Shown, int More) TileVariants(DesignRow template)
    {
        var all = template.Siblings;
        if (all.Count < 2)
        {
            return ([], 0);
        }

        if (all.Count <= TileSwatches)
        {
            return (all, 0);
        }

        var shown = all.Take(TileSwatches - 1).ToList();
        if (!shown.Exists(v => v.Id == template.Id))
        {
            shown = [all.FirstOrDefault(v => v.Id == template.Id) ?? template, .. all.Take(TileSwatches - 2)];
        }

        return (shown, all.Count - shown.Count);
    }

    /// <summary>The line that shows a font: the script sets the family, weight and style (data-dt-specimen) through the CSSOM.</summary>
    public static IHtmlContent Specimen(FontRow font, string text = "Sommerfest am See 0123 €")
        => new HtmlString($"<span class=\"dt-specimen\" data-dt-specimen data-family=\"{E(font.Family)}\" data-weight=\"{E(font.Weight)}\" data-style=\"{E(font.Style)}\">{E(text)}</span>");
}
