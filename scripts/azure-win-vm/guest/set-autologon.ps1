# Enables automatic logon for a local user. The password is read from stdin and
# stored as the LSA secret DefaultPassword (what Sysinternals Autologon does), so
# it never appears in a process command line, file, or the registry in plaintext.
param([Parameter(Mandatory = $true)][string]$UserName)
$ErrorActionPreference = 'Stop'
$password = [Console]::In.ReadLine()
if (-not $password) { throw 'no password on stdin' }

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DittoLsa {
  [StructLayout(LayoutKind.Sequential)]
  struct LSA_UNICODE_STRING { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }
  [StructLayout(LayoutKind.Sequential)]
  struct LSA_OBJECT_ATTRIBUTES { public int Length; public IntPtr RootDirectory; public IntPtr ObjectName; public uint Attributes; public IntPtr SecurityDescriptor; public IntPtr SecurityQualityOfService; }
  [DllImport("advapi32.dll")] static extern uint LsaOpenPolicy(IntPtr system, ref LSA_OBJECT_ATTRIBUTES attrs, uint access, out IntPtr handle);
  [DllImport("advapi32.dll")] static extern uint LsaStorePrivateData(IntPtr handle, ref LSA_UNICODE_STRING key, ref LSA_UNICODE_STRING data);
  [DllImport("advapi32.dll")] static extern uint LsaClose(IntPtr handle);
  [DllImport("advapi32.dll")] static extern int LsaNtStatusToWinError(uint status);
  static LSA_UNICODE_STRING Str(string s) {
    var u = new LSA_UNICODE_STRING();
    u.Buffer = Marshal.StringToHGlobalUni(s);
    u.Length = (ushort)(s.Length * 2);
    u.MaximumLength = (ushort)(s.Length * 2 + 2);
    return u;
  }
  public static void Store(string key, string value) {
    var attrs = new LSA_OBJECT_ATTRIBUTES();
    IntPtr policy;
    uint st = LsaOpenPolicy(IntPtr.Zero, ref attrs, 0x20 /* POLICY_CREATE_SECRET */, out policy);
    if (st != 0) throw new System.ComponentModel.Win32Exception(LsaNtStatusToWinError(st));
    var k = Str(key); var v = Str(value);
    try {
      st = LsaStorePrivateData(policy, ref k, ref v);
      if (st != 0) throw new System.ComponentModel.Win32Exception(LsaNtStatusToWinError(st));
    } finally {
      Marshal.ZeroFreeGlobalAllocUnicode(v.Buffer);
      Marshal.FreeHGlobal(k.Buffer);
      LsaClose(policy);
    }
  }
}
'@

[DittoLsa]::Store('DefaultPassword', $password)
$password = $null
$winlogon = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
Set-ItemProperty -Path $winlogon -Name AutoAdminLogon -Value '1'
Set-ItemProperty -Path $winlogon -Name DefaultUserName -Value $UserName
Set-ItemProperty -Path $winlogon -Name DefaultDomainName -Value $env:COMPUTERNAME
Remove-ItemProperty -Path $winlogon -Name DefaultPassword -ErrorAction SilentlyContinue
Write-Output "autologon enabled for $UserName (password stored as an LSA secret); takes effect on next boot"
