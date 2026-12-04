<?php
// Served by LocalValetDriver for any path outside the public whitelist.
http_response_code(404);
header('Content-Type: text/plain; charset=utf-8');
echo 'Not found';
