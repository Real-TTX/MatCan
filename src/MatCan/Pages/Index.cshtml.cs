using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.UiKit;

namespace MatCan.Pages;

/// <summary>
/// The start page (docs/PLAN-CANVA.md section 1.1, docs/PLAN-PLATFORM.md section 1.4): "Was möchtest du heute gestalten?", a search over everything the person may see, the formats as one row, what
/// they used last ("Zuletzt verwendet": the file browser in the mode "recent"; only when there is something), the templates picked for the month, and last the series.
/// </summary>
public sealed class IndexModel(Biz biz) : PageModelBase
{
    /// <summary>How many templates the row on the start page shows (the page "Vorlagen" has them all).</summary>
    public const int TemplatesShown = TemplatePicks.Shown;

    [Microsoft.AspNetCore.Mvc.BindProperty(SupportsGet = true)]
    public string? Q { get; set; }

    public string Greeting { get; private set; } = "";

    /// <summary>The AI design assistant is on and set up: the prompt "Mit KI entwerfen" is shown under the heading.</summary>
    public bool AiDesign { get; private set; }

    /// <summary>The designs shown that the person manages (the tile offers duplicate, rename and delete only for these).</summary>
    public IReadOnlySet<long> Manageable { get; private set; } = new HashSet<long>();

    /// <summary>The row "Zuletzt verwendet" (null while searching and as long as the person has used nothing: an empty box says nothing the formats above do not say better).</summary>
    public BrowserView? RecentView { get; private set; }

    /// <summary>The hits of a search among the person's own things (null when there was no search or nothing was found).</summary>
    public BrowserView? FoundView { get; private set; }

    public bool NothingFound { get; private set; }

    public IReadOnlyList<DesignRow> Templates { get; private set; } = [];

    /// <summary>The result of a search (null when there was no search).</summary>
    public DesignLogic.SearchResult? Search { get; private set; }

    public IReadOnlyList<OutputRow> RecentOutputs { get; private set; } = [];

    public async Task OnGetAsync()
    {
        Head("Start", null, ("Start", null));
        ViewData["OwnHead"] = true;
        Greeting = biz.User.Name ?? "";
        AiDesign = await AiLogic.IsAvailableAsync(biz);
        if (!string.IsNullOrWhiteSpace(Q))
        {
            Search = await DesignLogic.SearchAsync(biz, Q);
            Manageable = await DesignLogic.ManageableAsync(biz, Search.Templates.Select(d => d.Id));
            var found = await ItemLogic.QueryAsync(biz, new ItemQuery { Q = Search.Text, Recursive = true, ExcludeTemplates = true, Take = 1 });
            if (found.Total > 0)
            {
                FoundView = await BrowserViews.ForSearchAsync(biz, Search.Text);
            }

            NothingFound = found.Total == 0 && Search.Templates.Count == 0;
        }
        else
        {
            var recent = await ItemLogic.QueryAsync(biz, new ItemQuery { Scope = ItemScope.Recent, Take = 1, Kinds = [ItemKind.Design, ItemKind.DataList, ItemKind.OutputJob], ExcludeTemplates = true });
            RecentView = recent.Total > 0 ? await BrowserViews.ForRecentAsync(biz) : null;
            Templates = await DesignLogic.FeaturedTemplatesAsync(biz, TemplatesShown);
            RecentOutputs = await OutputLogic.RecentAsync(biz, 3);
        }
    }
}
