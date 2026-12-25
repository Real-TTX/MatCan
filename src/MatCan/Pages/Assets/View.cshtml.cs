using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Services;
using MatCan.UiKit;
using Microsoft.AspNetCore.Mvc;

namespace MatCan.Pages.Assets;

/// <summary>
/// One picture to look at and to use: a motif of the built-in library with its colours, or a picture of a team the person may not change. The form with the name, the tags and the key is
/// <c>/Assets/Edit/{id}</c>, for the people who may change it; everybody else is sent here from there.
/// </summary>
public sealed class ViewModel(Biz biz) : PageModelBase
{
    [BindProperty(SupportsGet = true)]
    public long Id { get; set; }

    public AssetRow Asset { get; private set; } = null!;

    /// <summary>The motif with all its colours; null for a picture of a person.</summary>
    public AssetMotif? Motif { get; private set; }

    /// <summary>The colour of the drawing when it exists in several.</summary>
    public string? Colour => Motif?.Variants.FirstOrDefault(v => v.Asset.Id == Asset.Id)?.Colour;

    /// <summary>Where the picture came from when a catalogue gave it: the credit belongs to the picture for everybody who uses it.</summary>
    public CreditRow? Source { get; private set; }

    public bool CanEdit { get; private set; }

    public string BackHref => Motif is null ? "/Assets" : AssetTabs.BuiltInUrl;

    public async Task<IActionResult> OnGetAsync()
    {
        if (await AssetLogic.GetAsync(biz, Id) is not { } asset)
        {
            return NotFound();
        }

        Asset = asset;
        Motif = await AssetMotifs.OfAssetAsync(biz, asset);
        CanEdit = await Access.LevelAsync(biz, ItemKind.Asset, asset.Id) >= AccessLevel.Manage;
        Source = CatalogLogic.SourceOf(CatalogLogic.Svc(biz).Registry, asset.Key, asset.Name, asset.SourceJson);
        var name = Motif?.Name ?? asset.Name;
        (string, string?)[] crumbs = Motif is null ? [("Bibliothek", null), ("Bilder", "/Assets"), (name, null)] : [("Bibliothek", null), ("Bilder", "/Assets"), ("Mitgeliefert", AssetTabs.BuiltInUrl), (name, null)];
        var size = asset is { Width: { } w, Height: { } h } && asset.Extension != "svg" ? $"{w} × {h} px" : asset.Extension.ToUpperInvariant();
        Head(name, Motif is null ? $"{size} · {Fmt.FileSize(asset.SizeBytes)}" : Colour is null ? Motif.Group : $"{Motif.Group} · {Colour}", crumbs);
        ViewData["Width"] = "narrow";
        ViewData["ActiveHref"] = "/Assets";
        return Page();
    }

    /// <summary>"In neuem Design verwenden": a design with the picture on it, opened in the editor. The form of the edit page posts here too.</summary>
    public async Task<IActionResult> OnPostUseAsync()
    {
        try
        {
            var design = await AssetLogic.NewDesignAsync(biz, Id);
            return Redirect($"/Designs/{design.Id}/Designer");
        }
        catch (BizException ex)
        {
            FlashError(ex.Message);
            return RedirectToPage(new { id = Id });
        }
    }
}
