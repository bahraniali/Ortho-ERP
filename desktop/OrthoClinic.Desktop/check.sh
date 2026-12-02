#!/usr/bin/env bash
# Checks the shell on a machine without Windows (decisions/0371): runs the core's tests, then compiles every C#
# file of the WinUI app against the real Windows App SDK, WebView2 and H.NotifyIcon assemblies, with stand-ins for
# the XAML compiler's output (tools/xaml-stubs.py). It cannot run the XAML compiler, MakePri or the app itself:
# those are checked on Windows (README.md, "Check on Windows").
# Needs the .NET 8 SDK and python3. Writes only under bin/ and obj/.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dotnet test "$here/tests/OrthoClinic.Desktop.Core.Tests" --nologo
stubs="$here/src/OrthoClinic.Desktop/obj/XamlCheckStubs.g.cs"
python3 "$here/tools/xaml-stubs.py" "$here/src/OrthoClinic.Desktop" "$stubs"
dotnet build "$here/src/OrthoClinic.Desktop" --nologo -t:Compile -p:EnableWindowsTargeting=true -p:WindowsAppSDKSelfContained=false -p:XamlCheckStubs="$stubs"
echo "check.sh: core tests passed and the WinUI app's C# compiles (XAML itself is checked on Windows)"
