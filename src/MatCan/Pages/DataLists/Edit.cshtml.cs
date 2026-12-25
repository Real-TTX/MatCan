using System.ComponentModel.DataAnnotations;
using MatCan.Controls;
using MatCan.Core.Data;
using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Rendering;

namespace MatCan.Pages.DataLists;

/// <summary>A column as the form posts it: the columns of a list are edited as a set.</summary>
public sealed class ColumnInput
{
    public string Key { get; set; } = "";

    public string? Label { get; set; }

    public string Type { get; set; } = "text";

    public int? Decimals { get; set; }

    public string? Category { get; set; }
}

/// <summary>
/// One data list in tabs: Allgemein, Spalten (key, label, type; or taken from a design), Zeilen (the grid of <c>datalist.js</c>) and Import/Export (CSV and
/// text pasted from Excel, with a preview and a mapping of the columns).
/// </summary>
[RequestSizeLimit(30_000_000)]
[RequestFormLimits(MultipartBodyLengthLimit = 30_000_000, ValueLengthLimit = 5_000_000)]
public sealed class EditModel(Biz biz) : PageModelBase
{
    public sealed class InputModel
    {
        [Required(ErrorMessage = "Bitte gib den Namen ein.")]
        [Display(Name = "Name")]
        public string Name { get; set; } = "";

        [Display(Name = "Beschreibung")]
        public string? Description { get; set; }

        public bool ContainsPersonalData { get; set; }
    }

    [BindProperty(SupportsGet = true)]
    public long? Id { get; set; }

    [BindProperty(SupportsGet = true)]
    public string? Tab { get; set; }

    [BindProperty]
    public InputModel Input { get; set; } = new();

    [BindProperty]
    public List<ColumnInput> Columns { get; set; } = [];

    [BindProperty]
    public long? DesignId { get; set; }

    [BindProperty]
    public IFormFile? CsvFile { get; set; }

    [BindProperty]
    public string? PasteText { get; set; }

    [BindProperty]
    public string? CsvText { get; set; }

    [BindProperty]
    public bool HasHeader { get; set; } = true;

    [BindProperty]
    public List<string> Mapping { get; set; } = [];

    [BindProperty]
    public string ImportMode { get; set; } = "append";

    [BindProperty(SupportsGet = true)]
    public long? AiRun { get; set; }

    /// <summary>The design whose editor the person comes from (<c>?design=</c>): the page then has a way back to it, on every tab and after every save.</summary>
    [BindProperty(SupportsGet = true, Name = "design")]
    public long? From { get; set; }

    public DataList? List { get; private set; }

    public int RowCount { get; private set; }

    public ImportPreview? Preview { get; private set; }

    public List<SelectListItem> DesignItems { get; private set; } = [];

    public List<SelectListItem> TypeItems { get; } =
    [
        new("Text", "text"), new("Mehrzeiliger Text", "multiline"), new("Zahl", "number"), new("Preis", "price"), new("Bild (Medium)", "image"),
    ];

    public List<SelectListItem> ModeItems { get; } = [new("Zeilen anhängen", "append"), new("Alle bisherigen Zeilen ersetzen", "replace")];

    public IReadOnlyList<string> Categories => AssetLogic.Categories;

    /// <summary>The person may change the list (Edit on it); a new list is always theirs to make.</summary>
    public bool CanEdit { get; private set; } = true;

    /// <summary>The person manages the list (delete, share, move).</summary>
    public bool CanManage { get; private set; } = true;

    /// <summary>The AI buttons are offered to people who may change the list, when the AI is switched on.</summary>
    public bool AiVisible => CanEdit && List is not null && AiLogic.IsEnabled(biz);

    /// <summary>Why the AI may not read this list (personal data, switch off), or null.</summary>
    public string? AiBlocked => List is null ? null : AiDataLogic.BlockedReason(biz, List);

    public bool IsAdmin => biz.IsAdmin;

    public IReadOnlyList<ColumnDef> CurrentColumns => List is null ? [] : DataListLogic.ColumnsOf(List);

    // ------------------------------------------------------------------------------------------------ get

    public async Task<IActionResult> OnGetAsync()
    {
        if (!await LoadAsync())
        {
            return Id is { } listId ? RedirectToPage("/Share/NoAccess", new { kind = "datalist", id = listId }) : NotFound();
        }

        FillForms();
        return Page();
    }

    public async Task<IActionResult> OnGetExportAsync()
    {
        try
        {
            var (bytes, name) = await DataListLogic.ExportCsvAsync(biz, Id ?? 0);
            return File(bytes, "text/csv; charset=utf-8", name);
        }
        catch (BizException)
        {
            return NotFound();
        }
    }

    // ------------------------------------------------------------------------------------------------ post: general

    public async Task<IActionResult> OnPostGeneralAsync()
    {
        if (!await LoadAsync())
        {
            return NotFound();
        }

        Tab = "general";
        FillColumnsOnly();
        if (!ModelState.IsValid)
        {
            return Page();
        }

        try
        {
            var saved = await DataListLogic.SaveGeneralAsync(biz, Id, new DataListLogic.ListInput(Input.Name, Input.Description, Input.ContainsPersonalData));
            Flash(Id is null ? "Die Datenliste ist angelegt. Lege jetzt die Spalten fest." : "Die Datenliste ist gespeichert.");
            return RedirectToPage("/DataLists/Edit", new { id = saved.Id, tab = Id is null ? "columns" : "general", design = From });
        }
        catch (BizException ex)
        {
            ModelState.AddModelError(ex.Field ?? string.Empty, ex.Message);
            return Page();
        }
    }

    public async Task<IActionResult> OnPostDuplicateAsync()
    {
        try
        {
            var copy = await DataListLogic.DuplicateAsync(biz, Id ?? 0);
            Flash("Die Datenliste ist dupliziert.");
            return RedirectToPage("/DataLists/Edit", new { id = copy.Id });
        }
        catch (BizException ex)
        {
            FlashError(ex.Message);
            return RedirectToPage(new { id = Id });
        }
    }

    public async Task<IActionResult> OnPostDeleteAsync()
    {
        try
        {
            await DataListLogic.DeleteAsync(biz, Id ?? 0);
            Flash("Die Datenliste ist gelöscht.");
            return RedirectToPage("/DataLists/Index");
        }
        catch (BizException ex)
        {
            FlashError(ex.Message);
            return RedirectToPage(new { id = Id });
        }
    }

    // ------------------------------------------------------------------------------------------------ post: columns

    public async Task<IActionResult> OnPostColumnsAsync()
    {
        ModelState.Clear();
        if (!await LoadAsync())
        {
            return NotFound();
        }

        Tab = "columns";
        FillGeneralOnly();
        try
        {
            var columns = Columns.Where(c => !string.IsNullOrWhiteSpace(c.Key) || !string.IsNullOrWhiteSpace(c.Label))
                .Select(c => ColumnDefs.Clean(c.Key?.Trim() ?? "", c.Label, c.Type, c.Decimals, c.Category)).ToList();
            await DataListLogic.SaveColumnsAsync(biz, Id ?? 0, columns);
            Flash("Die Spalten sind gespeichert.");
            return RedirectToPage(new { id = Id, tab = "columns", design = From });
        }
        catch (BizException ex)
        {
            ModelState.AddModelError(string.Empty, ex.Message);
            return Page();
        }
    }

    public async Task<IActionResult> OnPostFromDesignAsync()
    {
        if (DesignId is null)
        {
            FlashError("Bitte wähle ein Design aus.");
            return RedirectToPage(new { id = Id, tab = "columns", design = From });
        }

        try
        {
            var added = await DataListLogic.AddColumnsFromDesignAsync(biz, Id ?? 0, DesignId ?? 0);
            Flash(added == 0 ? "Alle Felder des Designs sind schon Spalten dieser Liste." : added == 1 ? "Eine Spalte ist dazugekommen." : $"{added} Spalten sind dazugekommen.");
        }
        catch (BizException ex)
        {
            FlashError(ex.Message);
        }

        return RedirectToPage(new { id = Id, tab = "columns", design = From });
    }

    // ------------------------------------------------------------------------------------------------ post: import

    public async Task<IActionResult> OnPostPreviewAsync()
    {
        ModelState.Clear();
        if (!await LoadAsync())
        {
            return NotFound();
        }

        Tab = "import";
        FillGeneralOnly();
        FillColumnsOnly();
        try
        {
            string text;
            if (CsvFile is { Length: > 0 } file)
            {
                if (file.Length > 10_000_000)
                {
                    throw new BizException("Die Datei ist zu groß für einen Import (höchstens 10 MB).");
                }

                await using var stream = file.OpenReadStream();
                using var buffer = new MemoryStream();
                await stream.CopyToAsync(buffer, HttpContext.RequestAborted);
                text = TextDecoder.Decode(buffer.ToArray());
            }
            else
            {
                text = PasteText ?? "";
            }

            Preview = await DataListLogic.PreviewImportAsync(biz, Id ?? 0, text, HasHeader);
            CsvText = text;
            Mapping = [.. Preview.SuggestedMapping];
        }
        catch (BizException ex)
        {
            ModelState.AddModelError("CsvFile", ex.Message);
        }

        return Page();
    }

    public async Task<IActionResult> OnPostImportAsync()
    {
        try
        {
            var count = await DataListLogic.ImportAsync(biz, Id ?? 0, new DataListLogic.ImportRequest(CsvText ?? "", HasHeader, Mapping, ImportMode == "replace"));
            Flash(count == 1 ? "Eine Zeile ist importiert." : $"{count} Zeilen sind importiert.");
            return RedirectToPage(new { id = Id, tab = "rows", design = From });
        }
        catch (BizException ex)
        {
            FlashError(ex.Message);
            return RedirectToPage(new { id = Id, tab = "import", design = From });
        }
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private async Task<bool> LoadAsync()
    {
        if (Id is { } id)
        {
            List = await DataListLogic.GetAsync(biz, id);
            if (List is null)
            {
                return false;
            }

            var place = await DataListLogic.PlaceAsync(biz, id);
            CanEdit = place.CanEdit;
            CanManage = place.CanManage;
            await ItemLogic.VisitAsync(biz, Data.Entities.ItemKind.DataList, id);

            RowCount = await DataListLogic.RowCountAsync(biz, id);
            DesignItems = Options.From(await DesignChoices.ForSeriesAsync(biz, also: From));
        }

        // an address that names a design the person may not see has no way back
        if (From is { } design && await DesignLogic.GetAsync(biz, design) is null)
        {
            From = null;
        }

        var title = List?.Name ?? "Neue Datenliste";
        Head(title, null, ("Serien", "/DataLists"), ("Datenlisten", "/DataLists"), (title, null));
        ViewData["ActiveHref"] = "/DataLists";
        ViewData["Width"] = Tab == "rows" ? "wide" : null;
        return true;
    }

    private void FillForms()
    {
        FillGeneralOnly();
        FillColumnsOnly();
    }

    private void FillGeneralOnly()
    {
        if (List is { } l && !ModelState.ContainsKey("Input.Name") && Input.Name == "")
        {
            Input = new InputModel { Name = l.Name, Description = l.Description, ContainsPersonalData = l.ContainsPersonalData };
        }
    }

    private void FillColumnsOnly()
    {
        if (Columns.Count == 0 && List is not null)
        {
            Columns = [.. CurrentColumns.Select(c => new ColumnInput { Key = c.Key, Label = c.Label, Type = c.Type, Decimals = c.Decimals, Category = c.Category })];
        }
    }
}
