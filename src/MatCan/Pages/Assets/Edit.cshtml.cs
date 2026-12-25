using System.ComponentModel.DataAnnotations;
using MatCan.Logic;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Rendering;

namespace MatCan.Pages.Assets;

/// <summary>
/// The form of a picture for the person who may change it: name, category, tags, and the key data lists use; the file (replace it, see what it is); where it is used. Everybody else is sent to
/// the page that shows it (<c>/Assets/{id}</c>): a form that is locked helps nobody.
/// </summary>
[RequestSizeLimit(60_000_000)]
[RequestFormLimits(MultipartBodyLengthLimit = 60_000_000)]
public sealed class EditModel(Biz biz) : PageModelBase
{
    public sealed class InputModel
    {
        [Required(ErrorMessage = "Bitte gib den Schlüssel ein.")]
        [Display(Name = "Schlüssel")]
        public string Key { get; set; } = "";

        [Required(ErrorMessage = "Bitte gib den Namen ein.")]
        [Display(Name = "Name")]
        public string Name { get; set; } = "";

        [Display(Name = "Kategorie")]
        public string Category { get; set; } = "Sonstiges";

        [Display(Name = "Stichwörter")]
        public string? Tags { get; set; }
    }

    [BindProperty(SupportsGet = true)]
    public long Id { get; set; }

    [BindProperty]
    public InputModel Input { get; set; } = new();

    [BindProperty]
    public IFormFile? NewFile { get; set; }

    [BindProperty(SupportsGet = true)]
    public string? Tab { get; set; }

    public AssetRow Asset { get; private set; } = null!;

    public AssetUsage Usage { get; private set; } = new([], []);

    /// <summary>Where the image came from, when a catalogue gave it (null for an upload or a built-in image).</summary>
    public CreditRow? Source { get; private set; }

    public List<SelectListItem> CategoryItems { get; private set; } = [];

    public string BackHref => Asset.SpaceId is null ? UiKit.AssetTabs.BuiltInUrl : "/Assets";

    /// <summary>The person manages the image (its area, or an administrator for a built-in one): only they change or delete it.</summary>
    private bool CanEdit { get; set; }

    public async Task<IActionResult> OnGetAsync()
    {
        if (!await LoadAsync())
        {
            return NotFound();
        }

        if (!CanEdit)
        {
            return RedirectToPage("/Assets/View", new { id = Id });
        }

        Input = new InputModel { Key = Asset.Key, Name = Asset.Name, Category = Asset.Category, Tags = Asset.Tags };
        return Page();
    }

    public async Task<IActionResult> OnPostAsync()
    {
        if (!await LoadAsync())
        {
            return NotFound();
        }

        if (!ModelState.IsValid)
        {
            return Page();
        }

        try
        {
            var message = "Das Bild ist gespeichert.";
            if (NewFile is { Length: > 0 } file)
            {
                await using var stream = file.OpenReadStream();
                using var buffer = new MemoryStream();
                await stream.CopyToAsync(buffer, HttpContext.RequestAborted);
                var replaced = await AssetLogic.ReplaceFileAsync(biz, Id, buffer.ToArray());
                message = replaced.Cleaned.Count > 0 ? "Das Bild ist gespeichert. Die neue Datei wurde bereinigt: " + string.Join(", ", replaced.Cleaned.Take(5)) + "." : "Das Bild ist gespeichert, die Datei ist ersetzt.";
            }

            await AssetLogic.UpdateAsync(biz, Id, new AssetLogic.AssetInput(Input.Key, Input.Name, Input.Category, Input.Tags));
            Flash(message);
            return RedirectToPage(new { id = Id, tab = Tab });
        }
        catch (BizException ex)
        {
            ModelState.AddModelError(ex.Field ?? string.Empty, ex.Message);
            Tab = ex.Field is null ? "file" : "general";
            return Page();
        }
    }

    public async Task<IActionResult> OnPostDeleteAsync()
    {
        try
        {
            await AssetLogic.DeleteAsync(biz, Id);
            Flash("Das Bild ist gelöscht.");
            return RedirectToPage("/Assets/Index");
        }
        catch (BizException ex)
        {
            FlashError(ex.Message);
            return RedirectToPage(new { id = Id });
        }
    }

    private async Task<bool> LoadAsync()
    {
        var asset = await AssetLogic.GetAsync(biz, Id);
        if (asset is null)
        {
            return false;
        }

        Asset = asset;
        CanEdit = await Access.LevelAsync(biz, Data.Entities.ItemKind.Asset, asset.Id) >= AccessLevel.Manage;
        Usage = await AssetLogic.UsageAsync(biz, asset.Key);
        Source = CatalogLogic.SourceOf(CatalogLogic.Svc(biz).Registry, asset.Key, asset.Name, asset.SourceJson);
        var categories = AssetLogic.Categories.Union(await AssetLogic.UsedCategoriesAsync(biz));
        CategoryItems = [.. categories.Select(c => new SelectListItem(c, c))];
        (string, string?)[] crumbs = asset.SpaceId is null ? [("Bibliothek", null), ("Bilder", "/Assets"), ("Mitgeliefert", BackHref), (asset.Name, null)] : [("Bibliothek", null), ("Bilder", "/Assets"), (asset.Name, null)];
        Head(asset.Name, null, crumbs);
        ViewData["Width"] = "narrow";
        ViewData["ActiveHref"] = "/Assets";
        return true;
    }
}
