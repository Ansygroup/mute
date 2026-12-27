/* Panic is abort in this build; these satisfy std backtrace references.
   _GCC_specific_handler returns ExceptionContinueSearch (1). */
int _GCC_specific_handler(void *a, void *b, void *c, void *d) { (void)a;(void)b;(void)c;(void)d; return 1; }
void *_Unwind_GetDataRelBase(void *c) { (void)c; return (void *)0; }
void *_Unwind_GetTextRelBase(void *c) { (void)c; return (void *)0; }
void *_Unwind_GetRegionStart(void *c) { (void)c; return (void *)0; }
void *_Unwind_GetLanguageSpecificData(void *c) { (void)c; return (void *)0; }
unsigned long long _Unwind_GetIPInfo(void *c, int *before) { (void)c; if (before) *before = 0; return 0; }
void _Unwind_SetGR(void *c, int i, unsigned long long v) { (void)c;(void)i;(void)v; }
void _Unwind_SetIP(void *c, unsigned long long v) { (void)c;(void)v; }
void _Unwind_Resume(void *c) { (void)c; for (;;) {} }
