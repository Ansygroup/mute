/* Minimal CRT startup for the Rust std windows-gnu binary.
   Rust std on Windows reads command line/environment/handles through
   Win32 itself; this only enters main and exits with its code. */
__declspec(dllimport) void __stdcall ExitProcess(unsigned int code);
int main(int argc, char **argv, char **envp);
void __main(void) {}
int mainCRTStartup(void) {
    int code = main(0, (char **)0, (char **)0);
    ExitProcess((unsigned int)code);
    return code;
}
