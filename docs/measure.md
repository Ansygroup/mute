# Measured numbers

Every row comes from the measure workflow on a GitHub Actions runner, not from the owner device.

The rows before 2026-12-08T15:44Z measured a development server, which starts the Vite bundler: their idle RSS near 1.1 GB is the bundler, not Mute. Rows from that time on measure the production server, and the two are not comparable.

| When (UTC)        | main     | Boot to ready | Idle RSS after 5 min | Task peak RAM | Task peak CPU | Errors                                                                        | Runner                                                          |
| ----------------- | -------- | ------------- | -------------------- | ------------- | ------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 2026-12-08T10:41Z | 2e9e3dbf | 5095 ms       | 1101848 KB           | 1217340       | 80.9          | request_failed= 1                                                             | AMD EPYC 9V45 96-Core Processor, 4 cores, 15.6 GB               |
| 2026-12-08T12:06Z | b42712c9 | 7056 ms       | 1090772 KB           | 1215892       | 81.0          | request_failed= 1                                                             | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB               |
| 2026-12-08T13:32Z | 81a1dda5 | 8341 ms       | 1102436 KB           | 1224392       | 71.4          | request_failed= 1                                                             | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB               |
| 2026-12-08T15:44Z | 87a1b3ef | 4022 ms       | 270360 KB            | 371544        | 60.8          | request_failed= 1                                                             | Intel(R) Xeon(R) 6975P-C, 4 cores, 15.3 GB                      |
| 2026-12-08T16:28Z | 1733797c | 5048 ms       | 261304 KB            | 360236        | 80.8          | request_failed= 1                                                             | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB               |
| 2026-12-10T10:17Z | 2e74ba7c | 6208 ms       | 276556 KB            | 384572        | 54.4          | request_failed= 1                                                             | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB               |
| 2026-12-11T10:59Z | 2658626d | 5033 ms       | 305508 KB            | 400836        | 83.0          | tool_schema= 4 turn_failed= 2 workspace_command_failed= 3                     | Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz, 4 cores, 15.6 GB |
| 2026-12-12T10:03Z | f6a78ce1 | 7045 ms       | 299772 KB            | 405564        | 45.7          | ERROR=2 free_tier_choice_failed= 2 turn_failed= 2 workspace_command_failed= 3 | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB               |
| 2026-12-12T11:43Z | db4f82e8 | 5038 ms       | 302900 KB            | 400136        | 83.4          | ERROR=5 free_tier_choice_failed= 2 turn_failed= 3 workspace_command_failed= 2 | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB               |
| 2026-12-15T10:42Z | 9648e9ff | 6048 ms       | 299380 KB            | 404776        | 74.9          | turn_failed= 2                                                                | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB               |
| 2026-12-15T12:58Z | 16cb3c81 | 5044 ms       | 282256 KB            | 393020        | 80.8          | turn_failed= 3                                                                | INTEL(R) XEON(R) PLATINUM 8573C, 4 cores, 15.6 GB               |
