using MatCan.Logic;
using Microsoft.AspNetCore.Mvc;

namespace MatCan.Pages.Outputs;

/// <summary>A new output. <c>?designId=</c> preselects the design and <c>&amp;listId=</c> the data list (the "Serienausgabe" button of the designer links here with the list of its preview).</summary>
public sealed class CreateModel(Biz biz) : OutputFormPage(biz)
{
    [BindProperty(SupportsGet = true)]
    public long? DesignId { get; set; }

    [BindProperty(SupportsGet = true)]
    public long? ListId { get; set; }

    public async Task<IActionResult> OnGetAsync()
    {
        // set first: the select offers the design the person comes from even while it is still blank
        Input.DesignId = DesignId;
        await PrepareAsync("Neue Serienausgabe", "Neue Serienausgabe");
        Input.DesignId = null;
        if (DesignId is { } id && DesignItems.Any(d => d.Value == id.ToString(System.Globalization.CultureInfo.InvariantCulture)))
        {
            var design = await DesignLogic.GetAsync(Biz, id);
            Input.DesignId = id;
            Input.Name = design is null ? "" : $"{design.Name} – Serienausgabe";
            Input.Dpi = (await DesignLogic.DocumentAsync(Biz, id)).Dpi;
        }

        // only one the person may see is among the choices: any other address says nothing
        if (ListId is { } list && ListItems.Any(l => l.Value == list.ToString(System.Globalization.CultureInfo.InvariantCulture)))
        {
            Input.DataListId = list;
        }

        return Page();
    }

    public async Task<IActionResult> OnPostAsync()
    {
        await PrepareAsync("Neue Serienausgabe", "Neue Serienausgabe");
        if (!ModelState.IsValid)
        {
            return Page();
        }

        try
        {
            var job = await OutputLogic.SaveAsync(Biz, null, ToLogic());
            Flash("Die Serienausgabe ist angelegt.");
            return RedirectToPage("/Outputs/Edit", new { id = job.Id });
        }
        catch (BizException ex)
        {
            ModelState.AddModelError(ex.Field ?? string.Empty, ex.Message);
            return Page();
        }
    }
}
