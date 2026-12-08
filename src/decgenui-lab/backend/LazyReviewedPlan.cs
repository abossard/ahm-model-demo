namespace DecGenUiLab;

internal sealed class LazyReviewedPlan(string path)
{
    private readonly object gate = new();
    private bool attempted;
    private ReviewedPlan? loaded;

    public ReviewedPlan? TryGet()
    {
        lock (gate)
        {
            if (attempted)
                return loaded;
            if (File.Exists(path))
                loaded = ReviewedPlan.Load(path);
            attempted = true;
            return loaded;
        }
    }
}
