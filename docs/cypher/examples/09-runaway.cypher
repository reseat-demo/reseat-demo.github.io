// Runaway query: a cartesian product over all seats. Press Stop.
// Relate WASM 1.5.0 has no statement timeout in the browser; Stop terminates
// the worker and reloads the data.
MATCH (a:Seat), (b:Seat), (c:Seat)
RETURN count(*) AS combinations
