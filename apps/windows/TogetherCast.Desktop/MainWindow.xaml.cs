using System.Windows;
using Microsoft.AspNetCore.Builder;
using Microsoft.Web.WebView2.Core;

namespace TogetherCast.Desktop;

public partial class MainWindow : Window
{
    WebApplication? host;
    public MainWindow() => InitializeComponent();

    async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            // Порт у локальній мережі відкривається лише за явною згодою користувача.
            var lan = MessageBox.Show("Дозволити друзям підключатися з вашої локальної мережі?\nЦе відкриє порт на цьому комп’ютері.",
                "TogetherCast", MessageBoxButton.YesNo, MessageBoxImage.Question) == MessageBoxResult.Yes;
            var (app, url) = await RoomHostService.StartAsync(new HostOptions(Port: lan ? 8787 : 0, Lan: lan));
            host = app;
            await Web.EnsureCoreWebView2Async();
            Web.CoreWebView2.PermissionRequested += (_, a) =>
            {
                if (new Uri(a.Uri).Host is "127.0.0.1" or "localhost") a.State = CoreWebView2PermissionState.Allow;
            };
            Web.Source = new Uri(url);
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "TogetherCast"); Close(); }
    }

    async void OnClosed(object? sender, EventArgs e) { if (host is not null) await host.StopAsync(); }
}
