namespace Studio.Web.Tests;

// These fictional messages belong exclusively to the isolated preview's local fixtures.
// Never substitute a value from an incoming request or a live Dataverse record.
internal static class SampleDetails
{
    public static string? Read(string type, bool hasException, string field) => field switch
    {
        "messageBlock" => Messages(type, hasException),
        "exceptionDetails" when hasException => ExceptionText(type),
        _ => null
    };

    private static string? Messages(string type, bool failed) => type switch
    {
        "Sales.ValidateOrder" => """
            [+0 ms] [INFO] Reading order lines.
            [+7 ms] [INFO] One line contains 8 units.
            [+15 ms] [INFO] Validated item codes and quantities.
            [+19 ms] [INFO] Order validation passed.
            """,
        "Warehouse.ReserveStock" => """
            [+0 ms] [INFO] Starting stock reservation.
            [+8 ms] [INFO] Reserving 8 units for one sales order line.
            [+27 ms] [INFO] Calling Update on new_stock.
            [+172 ms] [WARN] The availability check returned an allocation error.
            [+191 ms] [ERROR] Reservation aborted during availability check.
            """,
        "Warehouse.RecalculateAvailability" => """
            [+0 ms] [INFO] Reading outstanding reservations.
            [+21 ms] [INFO] On hand = 12 units
            [+25 ms] [INFO] Already reserved = 7 units
            [+29 ms] [INFO] Available units = 5
            [+41 ms] [INFO] Calling Create on new_allocation.
            [+79 ms] [WARN] The requested allocation exceeds available inventory.
            [+124 ms] [ERROR] Allocation rejected by validation.
            """,
        "Warehouse.ValidateAllocation" => """
            [+0 ms] [INFO] Starting Warehouse.ValidateAllocation.
            [+1 ms] [INFO] Create on new_allocation entered PreValidation.
            [+2 ms] [INFO] Checking requested quantity.
            [+3 ms] [INFO] Requested units = 8
            [+4 ms] [INFO] Quantity is a positive whole number.
            [+6 ms] [INFO] Reading the stock balance for this item.
            [+12 ms] [INFO] On hand = 12 units
            [+13 ms] [INFO] Already reserved = 7 units
            [+14 ms] [INFO] Available units = 5
            [+16 ms] [INFO] Comparing the requested quantity with available stock.
            [+17 ms] [WARN] The request exceeds availability by 3 units.
            [+18 ms] [INFO] Checking whether a partial allocation is allowed.
            [+21 ms] [INFO] The order requires the full quantity.
            [+22 ms] [WARN] A partial allocation would leave 3 units unfilled.
            [+24 ms] [INFO] Preparing a validation error for the order line.
            [+26 ms] [ERROR] Rejected allocation.
            [+28 ms] [ERROR] Insufficient stock.
            """,
        "Warehouse.StockNotice" => """
            [+0 ms] [INFO] Reading the updated stock level.
            [+36 ms] [INFO] The item reached its reorder threshold.
            [+81 ms] [INFO] Prepared a replenishment notice.
            """,
        "Catalog.ImportProducts" => ImportMessages(),
        "Catalog.NormalizeSku" => """
            [+0 ms] [INFO] Reading the product code.
            [+3 ms] [INFO] Trimming whitespace and normalizing case.
            [+9 ms] [INFO] The normalized SKU passed validation.
            """,
        "Fulfillment.SendShipment" => failed
            ? """
              [+0 ms] [INFO] Preparing a shipment request.
              [+38 ms] [INFO] Submitted the request to the carrier.
              [+1038 ms] [WARN] Still waiting for a shipment reference.
              [+1338 ms] [ERROR] Carrier acknowledgement timed out. Shipment status is unknown.
              """
            : """
              [+0 ms] [INFO] Preparing a shipment request.
              [+38 ms] [INFO] Submitted the request to the carrier.
              [+289 ms] [INFO] Received the shipment reference.
              """,
        "Fulfillment.DispatchOrder" => """
            [+0 ms] [INFO] Checking whether the order is ready to dispatch.
            [+31 ms] [INFO] Every order line is ready.
            [+72 ms] [INFO] Queued shipment processing.
            """,
        "DataQuality.ValidateAddress" => failed
            ? """
              [+0 ms] [INFO] Validating the account address.
              [+9 ms] [WARN] The country field is missing.
              [+18 ms] [ERROR] Cannot validate a postal code without a country.
              """
            : "[+0 ms] [INFO] No address fields changed. Skipping address validation.",
        "DataQuality.CheckRegion" => """
            [+0 ms] [INFO] Looking up the selected region.
            [+19 ms] [INFO] Found one active region.
            """,
        "DataQuality.ApplyRegion" => """
            [INFO] Checking the account region.
            [INFO] Applied the matching region to the account.
            """,
        "Service.RenewalReminder" => """
            [+0 ms] [INFO] Checking the contract renewal date.
            [+46 ms] [INFO] The contract is within its reminder window.
            [+121 ms] [INFO] Added a reminder to the renewal queue.
            """,
        "Service.AssignQueue" => """
            [+0 ms] [INFO] Evaluating routing rules for the new case.
            [+35 ms] [INFO] The case matches the support queue.
            [+301 ms] [INFO] Finished routing the case.
            """,
        "Service.WriteTimeline" => """
            [+0 ms] [INFO] Preparing a timeline entry for the case.
            [+71 ms] [INFO] Added the routing note.
            """,
        "Service.ValidateQueue" => """
            [+0 ms] [INFO] Checking whether the support queue accepts new cases.
            [+89 ms] [INFO] The queue is active and accepts this case type.
            """,
        "Finance.ReconcilePayment" => """
            [+0 ms] [INFO] Matching the new payment to an open invoice.
            [+54 ms] [INFO] The payment covers the remaining balance.
            [+644 ms] [INFO] Reconciliation completed.
            """,
        "Finance.WriteReceipt" => """
            [+0 ms] [INFO] Building the receipt from the payment amount.
            [+92 ms] [INFO] Linked the receipt to its invoice.
            """,
        "Finance.CheckCredit" => """
            [INFO] Checking the credit limit for the order.
            [WARN] The order exceeds the remaining credit.
            [ERROR] Credit approval is required before the order can proceed.
            """,
        "Billing.ValidateInvoice" => """
            [+0 ms] [INFO] Reading the invoice currency and payment terms.
            [+43 ms] [INFO] Validated currency and payment terms.
            """,
        "Billing.UpdateBalance" => """
            [+0 ms] [INFO] Applying the payment to the invoice.
            [+257 ms] [INFO] The remaining invoice balance is zero.
            """,
        "Billing.CalculateTax" => """
            [+0 ms] [INFO] Reading the taxable amount for the order line.
            [+29 ms] [INFO] Taxable amount = 90.00
            [+44 ms] [INFO] Tax rate = 10%
            [+67 ms] [INFO] Calculated tax = 9.00
            """,
        "Marketing.ApplyConsent" => """
            [+0 ms] [INFO] Comparing the previous and current contact preferences.
            [+31 ms] [INFO] Email consent changed.
            [+199 ms] [INFO] Applied the new preference.
            """,
        "Compliance.RecordConsent" => """
            [+0 ms] [INFO] Checking the consent source and effective date.
            [+89 ms] [INFO] Recorded the preference change.
            """,
        "Marketing.UpdateContact" => """
            [+0 ms] [INFO] Reading the changed contact fields.
            [+43 ms] [INFO] Validated the communication preferences.
            [+72 ms] [INFO] Finished updating the contact.
            """,
        "Marketing.SendNotice" => """
            [+0 ms] [INFO] Processing the queued contact update.
            [+40 ms] [INFO] Selected the preference confirmation template.
            [+153 ms] [INFO] The delivery service accepted the notice.
            """,
        "Sales.PriceOrder" => """
            [+0 ms] [INFO] Reading the sales order line.
            [+16 ms] [INFO] Base amount = 100.00
            [+176 ms] [INFO] Total including discount and tax = 99.00
            """,
        "Sales.ApplyDiscount" => """
            [+0 ms] [INFO] Evaluating the order discount.
            [+34 ms] [INFO] Applied a 10% discount.
            [+158 ms] [INFO] Discounted amount = 90.00
            """,
        "Sales.MergeAccounts" => """
            [+0 ms] [INFO] Checking account merge rules.
            [+67 ms] [INFO] Found two contacts to reassign.
            [+497 ms] [INFO] Completed the account merge.
            """,
        "Wingtip.CheckBooking" => """
            [+0 ms] [INFO] Checking booking dates and seat availability.
            [+64 ms] [INFO] Booking validation passed.
            """,
        "Wingtip.IssueTicket" => """
            [+0 ms] [INFO] Processing the queued booking update.
            [+27 ms] [INFO] Issued the ticket.
            """,
        "Boundary.Match" => """
            [+0 ms] [INFO] Reading contact fields.
            [+36 ms] [INFO] The contact meets the creation requirements.
            """,
        "Boundary.Other" => """
            [+0 ms] [INFO] Checking account status.
            [+42 ms] [ERROR] This update requires an active account.
            """,
        "Tie.EmptyCorrelation" => """
            [INFO] Processing the queued contact workflow.
            [WARN] The workflow context contains an empty correlation ID.
            [INFO] Finished checking the contact fields.
            """,
        "Tie.MissingCorrelation" => "[+0 ms] [WARN] No correlation ID was supplied for the queued contact update.",
        _ => null
    };

    private static string ImportMessages()
    {
        var lines = new List<string>
        {
            "[+0 ms] [INFO] Starting the catalog import.",
            "[+8 ms] [INFO] Found 24 products to normalize."
        };
        for (var index = 0; index < 24; index++)
        {
            var start = 16 + index * 105;
            lines.Add(FormattableString.Invariant($"[+{start} ms] [INFO] Product {index + 1} of 24 entered SKU normalization."));
            lines.Add(FormattableString.Invariant($"[+{start + 90} ms] [INFO] Product {index + 1} passed the catalog checks."));
        }
        lines.Add("[+2644 ms] [INFO] Import complete. 24 products processed, 0 rejected.");
        return string.Join('\n', lines);
    }

    private static string? ExceptionText(string type) => type switch
    {
        "Warehouse.ValidateAllocation" => """
            Microsoft.Xrm.Sdk.InvalidPluginExecutionException: Insufficient stock.
             ---> System.InvalidOperationException: Requested 8 units but only 5 are available.
               at Warehouse.StockPolicy.CheckQuantity(Int32 requested, Int32 available) in StockPolicy.cs:line 48
               at Warehouse.StockPolicy.Validate(Allocation allocation, StockBalance balance) in StockPolicy.cs:line 26
               at Warehouse.ValidateAllocation.CheckAvailability(Entity target) in ValidateAllocation.cs:line 74
               --- End of inner exception stack trace ---
               at Warehouse.ValidateAllocation.CheckAvailability(Entity target) in ValidateAllocation.cs:line 79
               at Warehouse.ValidateAllocation.Execute(IServiceProvider serviceProvider) in ValidateAllocation.cs:line 37
               at Microsoft.Xrm.Sdk.PluginPipeline.Execute(IPlugin plugin, IServiceProvider serviceProvider)

            ErrorCode: 0x80040265
            MessageName: Create
            PrimaryEntityName: new_allocation
            Stage: PreValidation
            Depth: 3

            Requested units = 8
            Available units = 5
            Shortfall = 3
            Partial allocation allowed = false

            Resolution: Reduce the quantity to 5 or fewer units, or replenish stock before retrying.
            """,
        "Warehouse.ReserveStock" => """
            Microsoft.Xrm.Sdk.InvalidPluginExecutionException: The stock reservation failed.
             ---> System.InvalidOperationException: The availability check rejected the reservation.
               at Warehouse.ReserveStock.UpdateStock(Entity stock) in ReserveStock.cs:line 63
               --- End of inner exception stack trace ---
               at Warehouse.ReserveStock.Execute(IServiceProvider serviceProvider) in ReserveStock.cs:line 41
            ErrorCode: 0x80040265
            """,
        "Warehouse.RecalculateAvailability" => """
            Microsoft.Xrm.Sdk.InvalidPluginExecutionException: Could not create the allocation.
             ---> System.InvalidOperationException: Insufficient stock for the requested allocation.
               at Warehouse.RecalculateAvailability.CreateAllocation(Entity allocation) in RecalculateAvailability.cs:line 52
               --- End of inner exception stack trace ---
               at Warehouse.RecalculateAvailability.Execute(IServiceProvider serviceProvider) in RecalculateAvailability.cs:line 34
            ErrorCode: 0x80040265
            """,
        "Fulfillment.SendShipment" => """
            Microsoft.Xrm.Sdk.InvalidPluginExecutionException: Shipment confirmation was not received.
             ---> System.TimeoutException: The carrier did not acknowledge the shipment within 1,300 ms.
               at Fulfillment.CarrierClient.WaitForConfirmation(TimeSpan timeout) in CarrierClient.cs:line 56
               --- End of inner exception stack trace ---
               at Fulfillment.SendShipment.Execute(IServiceProvider serviceProvider) in SendShipment.cs:line 44
            ErrorCode: 0x80040265
            Resolution: Verify the carrier status before resubmitting the shipment.
            """,
        "DataQuality.ValidateAddress" => """
            Microsoft.Xrm.Sdk.InvalidPluginExecutionException: The account address is missing its country.
               at DataQuality.ValidateAddress.CheckPostalCode(Entity account) in ValidateAddress.cs:line 27
               at DataQuality.ValidateAddress.Execute(IServiceProvider serviceProvider) in ValidateAddress.cs:line 18
            ErrorCode: 0x80040265
            """,
        "Finance.CheckCredit" => """
            Microsoft.Xrm.Sdk.InvalidPluginExecutionException: Credit approval is required.
               at Finance.CheckCredit.CheckLimit(Money amount) in CheckCredit.cs:line 38
               at Finance.CheckCredit.Execute(IServiceProvider serviceProvider) in CheckCredit.cs:line 22
            ErrorCode: 0x80040265
            """,
        "Boundary.Other" => """
            Microsoft.Xrm.Sdk.InvalidPluginExecutionException: The account must be active before updating its terms.
               at Boundary.Other.ValidateState(Entity account) in Other.cs:line 29
               at Boundary.Other.Execute(IServiceProvider serviceProvider) in Other.cs:line 17
            ErrorCode: 0x80040265
            """,
        _ => null
    };
}
