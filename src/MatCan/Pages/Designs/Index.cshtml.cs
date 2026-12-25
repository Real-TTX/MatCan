using Microsoft.AspNetCore.Mvc;

namespace MatCan.Pages.Designs;

/// <summary>
/// /Designs is an old address: the list of designs is "Projekte" with the filter Art = Designs, and <c>?filter=templates</c> (the old menu item "Vorlagen") is the page <c>/Templates</c>. A search text goes along.
/// </summary>
public sealed class IndexModel : PageModelBase
{
    public IActionResult OnGet()
    {
        var q = Request.Query["q"].ToString();
        var search = string.IsNullOrWhiteSpace(q) ? "" : "q=" + Uri.EscapeDataString(q);
        return Request.Query["filter"] == "templates"
            ? Redirect("/Templates" + (search.Length > 0 ? "?" + search : ""))
            : Redirect("/Projekte?art=design" + (search.Length > 0 ? "&" + search : ""));
    }
}
